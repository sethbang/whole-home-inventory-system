"""Backup router — thin HTTP shim over ``services.backups.BackupService``.

All validation, filesystem work, and DB mutation lives in the service layer.
The router is responsible only for binding FastAPI dependencies, translating
between ``UploadFile`` / ``StreamingResponse`` and service calls, and
centralizing the unexpected-error scrub to keep Python exception strings out
of response bodies.

Note: we intentionally do NOT use ``from __future__ import annotations`` in
router modules — FastAPI + Pydantic rely on runtime-evaluated type hints for
body/query parameter resolution, and the combination with decorators like
``@limiter.limit`` that wrap the function makes the forward-reference
resolution fail at request time.
"""

import logging
import os
import shutil
import uuid
from typing import Optional, Union

from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from .. import models, schemas
from ..database import get_db
from ..rate_limit import limiter
from ..security import get_current_active_user
from ..services.backups import BackupService, _backup_dir

logger = logging.getLogger(__name__)

router = APIRouter()


def _service(db: Session, user: models.User) -> BackupService:
    return BackupService(db=db, user=user)


@router.post(
    "/backups",
    response_model=Union[schemas.JobReference, schemas.Backup],
)
@limiter.limit("5/hour")
async def create_backup(
    request: Request,  # required by slowapi
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    """Enqueue a backup when the ARQ worker is active, otherwise run inline.

    The response shape is discriminated:
    * ``{ kind: "job", job_id }`` → caller should poll
      ``GET /api/jobs/{job_id}`` until the status is ``complete``.
    * ``Backup`` (the full resource) → sync path; the backup row is
      already persisted and listed.
    """
    pool = getattr(request.app.state, "arq", None)
    if pool is not None:
        try:
            job = await pool.enqueue_job(
                "backup_create", user_id=str(current_user.id)
            )
        except Exception:
            logger.exception("backup_create enqueue failed; falling back to sync path")
        else:
            if job is not None:
                return schemas.JobReference(job_id=job.job_id)

    try:
        return _service(db, current_user).create()
    except HTTPException:
        raise
    except Exception:
        logger.exception("backup creation failed")
        raise HTTPException(status_code=500, detail="Failed to create backup")


@router.get("/backups", response_model=schemas.BackupList)
async def list_backups(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    return {"backups": _service(db, current_user).list()}


@router.post(
    "/backups/{backup_id}/restore",
    response_model=Union[schemas.JobReference, schemas.RestoreResponse],
)
@limiter.limit("3/hour")
async def restore_backup(
    request: Request,  # required by slowapi
    backup_id: str,
    dry_run: bool = Query(
        True,
        description=(
            "When true (the default), return a non-destructive preview describing "
            "what would be restored. When false the caller MUST supply "
            "confirm_item_count in the body, matching the server-side item count."
        ),
    ),
    body: Optional[schemas.RestoreRequest] = Body(None),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    svc = _service(db, current_user)
    try:
        # Dry-run preview is cheap (<1s) — always run it inline so the
        # UI doesn't spin up polling for a synchronous answer.
        if dry_run:
            return svc.preview_restore(backup_id)

        # Ownership gate + confirm_item_count validation: run them
        # up-front so a bad request fails fast instead of inside a
        # worker job the caller would then need to poll.
        svc.validate_restore_request(
            backup_id, body.confirm_item_count if body else None
        )

        pool = getattr(request.app.state, "arq", None)
        if pool is not None:
            try:
                job = await pool.enqueue_job(
                    "backup_restore",
                    user_id=str(current_user.id),
                    backup_id=backup_id,
                    confirm_item_count=body.confirm_item_count if body else None,
                )
            except Exception:
                logger.exception("backup_restore enqueue failed; falling back to sync")
            else:
                if job is not None:
                    return schemas.JobReference(job_id=job.job_id)

        return svc.commit_restore(backup_id, body.confirm_item_count if body else None)
    except HTTPException:
        raise
    except Exception:
        logger.exception("error restoring backup %s", backup_id)
        raise HTTPException(status_code=500, detail="Restore failed; check server logs")


@router.post("/backups/upload")
async def upload_backup(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    # Stage the upload to disk before handing it to the service. The service
    # validates magic bytes and decompressed size — trusting the extension or
    # the content-type header would be unsafe.
    #
    # The client-supplied filename is display-only: it never becomes part of
    # an on-disk path. Staging uses a server-generated name, and whatever is
    # still at that path when we're done (rejected upload, crash) is removed.
    backup_dir = _backup_dir()
    staged_path = os.path.join(backup_dir, f"staging_{uuid.uuid4().hex}.zip")
    try:
        try:
            with open(staged_path, "wb") as buffer:
                shutil.copyfileobj(file.file, buffer)
        except OSError:
            logger.exception("failed writing uploaded backup to disk")
            raise HTTPException(
                status_code=500, detail="Error processing backup file"
            )

        try:
            return _service(db, current_user).upload(
                file.filename or "", staged_path
            )
        except HTTPException:
            raise
        except Exception:
            logger.exception("error processing uploaded backup")
            raise HTTPException(
                status_code=500, detail="Error processing backup file"
            )
    finally:
        if os.path.exists(staged_path):
            try:
                os.remove(staged_path)
            except OSError:
                logger.warning("could not clean up staged upload")


@router.delete("/backups/{backup_id}")
async def delete_backup(
    backup_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    _service(db, current_user).delete(backup_id)
    return {"message": "Backup deleted successfully"}


@router.get("/backups/{backup_id}/download")
async def download_backup(
    backup_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_active_user),
):
    backup, path = _service(db, current_user).get_download_path(backup_id)
    try:
        response = FileResponse(
            str(path),
            media_type="application/zip",
            filename=backup.filename,
        )
        response.headers["Content-Disposition"] = (
            f'attachment; filename="{backup.filename}"'
        )
        return response
    except Exception:
        logger.exception("error serving backup file")
        raise HTTPException(status_code=500, detail="Error serving backup file")
