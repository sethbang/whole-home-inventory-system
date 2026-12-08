"""Backup service — create / list / restore / upload / delete / download.

Extracted from ``routers/backups.py`` in v2.2 alongside ImageService. The
v2.1 security rewrite (magic-byte zip validation, dry-run/confirm gating,
selectinload, scrubbed error leakage) is preserved verbatim; this module
just relocates it behind a service interface so the router can be a thin
shim and so the logic is testable without the HTTP harness.

All methods enforce ownership against ``self.user``. The service is sync:
the original router handlers were ``async def`` but performed only blocking
disk / DB I/O, so there was no real concurrency benefit. FastAPI will run
sync handlers in the default threadpool.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import tempfile
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from .. import models
from ..settings import settings
from ..utctime import utcnow
from .images import (
    EXT_BY_FORMAT,
    ImageService,
    remove_image_files_from_disk,
    resolve_inside,
    validate_image_bytes,
)

logger = logging.getLogger(__name__)

# Cap total decompressed size of an uploaded backup zip. Multiplier chosen to
# give real backups (many images + data.json) headroom while refusing the
# classic zip-bomb shape where a small zip expands to many gigabytes.
MAX_BACKUP_DECOMPRESSED_BYTES = settings.MAX_UPLOAD_BYTES * 20


def inspect_backup_zip(file_path: str) -> int:
    """Validate a backup zip and return total uncompressed size.

    Raises HTTPException(400) for malformed zips, (413) for oversized archives.
    Uses stdlib's own structural checks rather than trusting the ``.zip``
    extension — an attacker can rename any file to ``.zip``.
    """
    if not zipfile.is_zipfile(file_path):
        raise HTTPException(
            status_code=400, detail="Uploaded file is not a valid zip archive"
        )

    try:
        with zipfile.ZipFile(file_path, "r") as zf:
            corrupt = zf.testzip()
            if corrupt is not None:
                raise HTTPException(
                    status_code=400, detail="Backup zip contains a corrupt entry"
                )
            total = sum(info.file_size for info in zf.infolist())
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Backup zip is malformed")

    if total > MAX_BACKUP_DECOMPRESSED_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Backup archive exceeds the maximum allowed decompressed size",
        )
    return total


_UNSAFE_DISPLAY_CHARS = re.compile(r"[^A-Za-z0-9 ._()-]")


def _safe_display_name(filename: str) -> str:
    """Reduce a client-supplied filename to a harmless display label.

    Drops any directory part and replaces everything outside a small
    allowlist, so the label is safe to echo in a ``Content-Disposition``
    header (no quotes, semicolons, or control characters).
    """
    base = os.path.basename(filename.replace("\\", "/"))
    cleaned = _UNSAFE_DISPLAY_CHARS.sub("_", base).strip(" .")[:200]
    return cleaned if cleaned.lower().endswith(".zip") else "backup.zip"


def _backup_dir() -> str:
    path = str(settings.backup_path)
    os.makedirs(path, exist_ok=True)
    return path


# Item columns written to and read back from data.json. Everything except
# the server-owned id/owner_id. Restore treats every key as optional so
# backups written by older versions (which lacked barcode and the pricing
# columns) still restore.
_BACKUP_STR_FIELDS = (
    "brand",
    "model_number",
    "serial_number",
    "barcode",
    "notes",
    "price_provider",
)
_BACKUP_FLOAT_FIELDS = (
    "purchase_price",
    "current_value",
    "estimated_value_low",
    "estimated_value_median",
    "estimated_value_high",
)
_BACKUP_DATETIME_FIELDS = (
    "purchase_date",
    "warranty_expiration",
    "price_last_checked",
    "created_at",
    "updated_at",
)
_BACKUP_CORE_STR_FIELDS = ("name", "category", "location")


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _serialize_item(item: models.Item) -> dict[str, Any]:
    data: dict[str, Any] = {"id": str(item.id)}
    for field in _BACKUP_CORE_STR_FIELDS + _BACKUP_STR_FIELDS:
        data[field] = getattr(item, field)
    for field in _BACKUP_FLOAT_FIELDS:
        data[field] = getattr(item, field)
    for field in _BACKUP_DATETIME_FIELDS:
        data[field] = _iso(getattr(item, field))
    data["custom_fields"] = item.custom_fields
    data["images"] = []
    return data


def _parse_backup_text(field: str, value: Any) -> str | None:
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)  # e.g. a barcode stored as a number by an old import
    raise ValueError(f"invalid {field}")


def _parse_backup_float(field: str, value: Any) -> float | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, bool):
        raise ValueError(f"invalid {field}")
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)  # e.g. "499" stored as text by an old import
        except ValueError:
            pass
    raise ValueError(f"invalid {field}")


def _parse_backup_item(item_data: Any) -> dict[str, Any]:
    """Turn one data.json item into ``models.Item`` kwargs, or raise ValueError.

    Accepts anything the app itself can have stored (every column is
    nullable, and older imports wrote loosely typed values), and rejects
    only what can't be stored: non-numeric prices, unparseable dates,
    nested objects in text fields. Missing keys are fine, so backups from
    older versions still load.
    """
    if not isinstance(item_data, dict):
        raise ValueError("item is not an object")
    kwargs: dict[str, Any] = {}
    for field in _BACKUP_CORE_STR_FIELDS + _BACKUP_STR_FIELDS:
        kwargs[field] = _parse_backup_text(field, item_data.get(field))
    for field in _BACKUP_FLOAT_FIELDS:
        kwargs[field] = _parse_backup_float(field, item_data.get(field))
    for field in _BACKUP_DATETIME_FIELDS:
        value = item_data.get(field)
        if value in (None, ""):
            kwargs[field] = None
            continue
        if not isinstance(value, str):
            raise ValueError(f"invalid {field}")
        try:
            kwargs[field] = datetime.fromisoformat(value)
        except ValueError:
            raise ValueError(f"invalid {field}") from None
    # JSON column: restore whatever shape was backed up, legacy ones included.
    kwargs["custom_fields"] = item_data.get("custom_fields")
    images = item_data.get("images")
    if images is not None and not isinstance(images, list):
        raise ValueError("invalid images")
    # Let the column defaults stamp timestamps the archive didn't carry.
    for field in ("created_at", "updated_at"):
        if kwargs[field] is None:
            del kwargs[field]
    return kwargs


class BackupService:
    def __init__(self, db: Session, user: models.User):
        self.db = db
        self.user = user

    # -- internal helpers ---------------------------------------------------

    def _owned_backup(self, backup_id: str) -> models.Backup:
        stmt = select(models.Backup).where(
            models.Backup.id == backup_id,
            models.Backup.owner_id == self.user.id,
        )
        backup = self.db.execute(stmt).scalar_one_or_none()
        if backup is None:
            raise HTTPException(status_code=404, detail="Backup not found")
        return backup

    def _own_items(self):
        stmt = (
            select(models.Item)
            .options(selectinload(models.Item.images))
            .where(models.Item.owner_id == self.user.id)
        )
        return list(self.db.execute(stmt).scalars().all())

    # -- create -------------------------------------------------------------

    def create(self) -> models.Backup:
        """Snapshot the user's items + images into a zip and persist a Backup."""
        owner_id = (
            str(self.user.id) if not isinstance(self.user.id, str) else self.user.id
        )
        backup = models.Backup(owner_id=owner_id, status="in_progress")
        self.db.add(backup)
        self.db.flush()
        self.db.commit()
        self.db.refresh(backup)

        try:
            self._write_backup_file(owner_id, backup)
            self.db.refresh(backup)
            return backup
        except Exception:
            logger.exception("backup creation failed for user %s", owner_id)
            backup.status = "failed"
            backup.error_message = "Failed to create backup"
            self.db.commit()
            raise HTTPException(status_code=500, detail="Failed to create backup")

    def _write_backup_file(self, owner_id: str, backup_record: models.Backup) -> None:
        logger.info("starting backup for user %s", owner_id)
        items = self._own_items()

        backup_dir = _backup_dir()
        temp_dir = os.path.join(backup_dir, f"temp_{owner_id}")
        os.makedirs(temp_dir, exist_ok=True)

        try:
            backup_data = {
                "items": [],
                "created_at": utcnow().isoformat(),
                "version": "1.0",
            }
            images_dir = os.path.join(temp_dir, "images")
            os.makedirs(images_dir, exist_ok=True)

            # Images on disk live at ``settings.upload_path / filename``
            # (absolute, e.g. ``/app/backend/uploads/foo.jpg``). The
            # ``ItemImage.file_path`` column stores a *relative* URL-style
            # path ``uploads/foo.jpg`` for the frontend to consume via the
            # ``/uploads`` static mount — it isn't directly resolvable from
            # the backend's CWD. Resolving via ``settings.upload_path`` here
            # is what actually copies the bytes into the zip.
            upload_dir = str(settings.upload_path)
            image_count = 0
            for item in items:
                item_data = _serialize_item(item)
                for image in item.images:
                    image_count += 1
                    on_disk = resolve_inside(upload_dir, image.filename)
                    if on_disk is not None and os.path.exists(on_disk):
                        backup_image_path = os.path.join(images_dir, image.filename)
                        shutil.copy2(on_disk, backup_image_path)
                        item_data["images"].append(
                            {
                                "id": str(image.id),
                                "filename": image.filename,
                                "created_at": image.created_at.isoformat(),
                            }
                        )
                    else:
                        logger.warning(
                            "image file missing on disk, skipping from backup: "
                            "item=%s image=%s expected_at=%s",
                            item.id,
                            image.id,
                            on_disk,
                        )
                backup_data["items"].append(item_data)

            with open(os.path.join(temp_dir, "data.json"), "w") as f:
                json.dump(backup_data, f, indent=2)

            timestamp = utcnow().strftime("%Y%m%d_%H%M%S")
            zip_filename = f"backup_{owner_id}_{timestamp}.zip"
            zip_path = os.path.join(backup_dir, zip_filename)

            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
                for root, _, files in os.walk(temp_dir):
                    for file in files:
                        file_path = os.path.join(root, file)
                        arcname = os.path.relpath(file_path, temp_dir)
                        zf.write(file_path, arcname)

            backup_record.filename = zip_filename
            backup_record.file_path = zip_path
            backup_record.size_bytes = os.path.getsize(zip_path)
            backup_record.item_count = len(items)
            backup_record.image_count = image_count
            backup_record.status = "completed"
            self.db.commit()
        finally:
            if os.path.exists(temp_dir):
                shutil.rmtree(temp_dir, ignore_errors=True)

    # -- list ---------------------------------------------------------------

    def list(self) -> list[models.Backup]:
        """Return this user's completed backups (newest first)."""
        stmt = (
            select(models.Backup)
            .where(
                models.Backup.owner_id == self.user.id,
                models.Backup.filename.isnot(None),
                models.Backup.file_path.isnot(None),
                models.Backup.size_bytes.isnot(None),
                models.Backup.item_count.isnot(None),
                models.Backup.image_count.isnot(None),
            )
            .order_by(models.Backup.created_at.desc())
        )
        rows = list(self.db.execute(stmt).scalars().all())
        return [
            b
            for b in rows
            if all(
                [
                    b.filename,
                    b.file_path,
                    b.size_bytes is not None,
                    b.item_count is not None,
                    b.image_count is not None,
                ]
            )
        ]

    # -- restore ------------------------------------------------------------

    def preview_restore(self, backup_id: str) -> dict[str, Any]:
        """Non-destructive: return the restore plan without touching DB state."""
        backup, backup_data = self._prepare_restore(backup_id)
        current_item_count = self._current_item_count()
        backup_item_count = len(backup_data["items"])
        backup_image_count = sum(
            len(it.get("images", [])) for it in backup_data["items"]
        )
        return {
            "success": True,
            "message": (
                f"Dry run: restoring this backup will delete {current_item_count} "
                f"existing item(s) and replace them with {backup_item_count} "
                f"item(s) from the archive. Re-submit with dry_run=false and "
                f"confirm_item_count={current_item_count} to proceed."
            ),
            "dry_run": True,
            "current_item_count": current_item_count,
            "backup_item_count": backup_item_count,
            "backup_image_count": backup_image_count,
        }

    def validate_restore_request(
        self, backup_id: str, confirm_item_count: int | None
    ) -> None:
        """Fail-fast preflight checks for a commit_restore call.

        Runs cheaply (ownership lookup + a SELECT COUNT) so the router
        can reject bad requests before enqueueing a worker job. The
        same checks still run inside ``commit_restore`` in case anyone
        calls the service directly — ARQ task, test fixture, etc.
        """
        self._owned_backup(backup_id)  # 404 if not found / not owned
        current_item_count = self._current_item_count()

        if confirm_item_count is None:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Restore requires confirm_item_count in the request body when "
                    "dry_run is false. Run with dry_run=true first to see the "
                    "current count."
                ),
            )
        if confirm_item_count != current_item_count:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"confirm_item_count ({confirm_item_count}) does not match the "
                    f"current server-side item count ({current_item_count}). The "
                    "inventory likely changed since you previewed this restore; "
                    "fetch a fresh preview and try again."
                ),
            )

    def commit_restore(
        self, backup_id: str, confirm_item_count: int | None
    ) -> dict[str, Any]:
        """Destructive: replace the user's items with the backup's, all or nothing.

        Every item is parsed and checked before anything is deleted; an
        invalid archive is rejected with 400 and the inventory untouched.
        The delete + recreate runs in one transaction. If anything fails
        midway, the transaction rolls back and any image files already
        written are removed, so the user keeps their previous inventory.
        Only after a successful commit are the replaced items' image files
        removed and thumbnails generated for the restored images.
        """
        # Validation runs up-front in the router too, but re-checking here
        # keeps the service safe against direct callers (worker tasks, tests).
        self.validate_restore_request(backup_id, confirm_item_count)
        current_item_count = self._current_item_count()
        backup, backup_data = self._prepare_restore(backup_id)

        parsed: list[tuple[dict[str, Any], dict[str, Any]]] = []
        problems: list[str] = []
        for index, item_data in enumerate(backup_data["items"], start=1):
            label = (
                item_data.get("name") if isinstance(item_data, dict) else None
            ) or f"#{index}"
            try:
                parsed.append((_parse_backup_item(item_data), item_data))
            except ValueError as exc:
                problems.append(f"{label}: {exc}")
        if problems:
            shown = "; ".join(problems[:5])
            more = f" (and {len(problems) - 5} more)" if len(problems) > 5 else ""
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Backup has {len(problems)} invalid item(s); nothing was "
                    f"changed. {shown}{more}"
                ),
            )

        old_image_filenames = list(
            self.db.execute(
                select(models.ItemImage.filename)
                .join(models.Item, models.Item.id == models.ItemImage.item_id)
                .where(models.Item.owner_id == self.user.id)
            ).scalars()
        )

        backup_dir = _backup_dir()
        upload_dir = str(settings.upload_path)
        os.makedirs(upload_dir, exist_ok=True)
        temp_dir = tempfile.mkdtemp(dir=backup_dir, prefix=f"restore_{self.user.id}_")

        written_files: list[str] = []
        restored_images: list[models.ItemImage] = []
        image_errors: list[str] = []
        try:
            with zipfile.ZipFile(backup.file_path, "r") as zip_ref:
                zip_ref.extractall(temp_dir)

            # Delete child ``item_images`` rows before the parent ``items``
            # rows. The 20260423_0008 migration promoted the FK to
            # ``ON DELETE CASCADE`` at the DB level so this is defensive —
            # SQLite doesn't enforce FKs unless the pragma is on.
            item_id_subq = (
                select(models.Item.id)
                .where(models.Item.owner_id == self.user.id)
                .scalar_subquery()
            )
            self.db.execute(
                delete(models.ItemImage)
                .where(models.ItemImage.item_id.in_(item_id_subq))
                .execution_options(synchronize_session=False)
            )
            self.db.execute(
                delete(models.Item)
                .where(models.Item.owner_id == self.user.id)
                .execution_options(synchronize_session=False)
            )

            for kwargs, item_data in parsed:
                new_item = models.Item(owner_id=self.user.id, **kwargs)
                self.db.add(new_item)
                self.db.flush()
                for image_data in item_data.get("images") or []:
                    restored_name = self._restore_image_file(
                        temp_dir, upload_dir, image_data, image_errors
                    )
                    if restored_name is None:
                        continue
                    written_files.append(restored_name)
                    image = models.ItemImage(
                        item_id=new_item.id,
                        filename=restored_name,
                        file_path=os.path.join("uploads", restored_name),
                    )
                    self.db.add(image)
                    restored_images.append(image)

            self.db.commit()
        except Exception:
            self.db.rollback()
            for name in written_files:
                remove_image_files_from_disk(name)
            logger.exception("restore of backup %s failed; rolled back", backup_id)
            raise HTTPException(
                status_code=500,
                detail="Restore failed; nothing was changed. Check server logs.",
            )
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

        # The restore is committed. Cleanup below is best effort: a failure
        # here is logged but must not report a successful restore as failed.
        try:
            self._remove_replaced_image_files(old_image_filenames)
        except Exception:
            logger.exception("post-restore file cleanup failed for %s", backup_id)
        image_service = ImageService(db=self.db, user=self.user)
        for image in restored_images:
            try:
                image_service.generate_thumbnail(image.id)
            except Exception:
                logger.exception("thumbnail generation failed after restore")

        return {
            "success": True,
            "message": "Backup restored successfully",
            "items_restored": len(parsed),
            "images_restored": len(restored_images),
            "errors": image_errors or None,
            "dry_run": False,
            "current_item_count": current_item_count,
            "backup_item_count": len(backup_data["items"]),
            "backup_image_count": sum(
                len(it.get("images") or [])
                for it in backup_data["items"]
                if isinstance(it, dict)
            ),
        }

    def _remove_replaced_image_files(self, old_image_filenames: list[str]) -> None:
        # Committed: remove the replaced items' files, unless another row
        # still points at the same file (restores before 3.3.2 reused the
        # archive's filenames, so users who restored the same backup can
        # share one file).
        still_used = (
            set(
                self.db.execute(
                    select(models.ItemImage.filename).where(
                        models.ItemImage.filename.in_(old_image_filenames)
                    )
                ).scalars()
            )
            if old_image_filenames
            else set()
        )
        for filename in old_image_filenames:
            if filename not in still_used:
                remove_image_files_from_disk(filename)

    @staticmethod
    def _restore_image_file(
        temp_dir: str, upload_dir: str, image_data: Any, errors: list[str]
    ) -> str | None:
        """Copy one archived image into ``upload_dir`` under a fresh name.

        ``data.json`` is untrusted input: its filename is only used to locate
        the archive member (and must be a plain name inside ``images/``), the
        bytes must pass the same validation as a live upload, and the file
        lands under a server-generated name so it can't overwrite another
        upload. Returns the new filename, or ``None`` if the image was skipped.
        """
        source_name = image_data.get("filename") if isinstance(image_data, dict) else None
        if not isinstance(source_name, str):
            errors.append("Skipped image with missing filename")
            return None
        source_path = resolve_inside(os.path.join(temp_dir, "images"), source_name)
        if source_path is None:
            logger.warning("skipping unsafe image filename in backup: %r", source_name)
            errors.append(f"Skipped image with unsafe filename {source_name!r}")
            return None
        if not os.path.isfile(source_path):
            return None
        with open(source_path, "rb") as fh:
            data = fh.read()
        try:
            pil_format = validate_image_bytes(data)
        except HTTPException:
            logger.warning("skipping invalid image in backup: %r", source_name)
            errors.append(f"Skipped invalid image {source_name!r}")
            return None
        timestamp = utcnow().strftime("%Y%m%d_%H%M%S")
        new_name = (
            f"{timestamp}_{uuid.uuid4()}{EXT_BY_FORMAT.get(pil_format, '.bin')}"
        )
        target = os.path.join(upload_dir, new_name)
        try:
            with open(target, "wb") as fh:
                fh.write(data)
        except BaseException:
            # Don't leave a truncated file behind (e.g. disk full); the
            # caller only tracks files that were written completely.
            if os.path.exists(target):
                os.remove(target)
            raise
        return new_name

    def _current_item_count(self) -> int:
        stmt = select(models.Item).where(models.Item.owner_id == self.user.id)
        return len(list(self.db.execute(stmt).scalars().all()))

    def _prepare_restore(self, backup_id: str) -> tuple[models.Backup, dict[str, Any]]:
        """Validate backup + extract data.json without mutating the DB."""
        backup = self._owned_backup(backup_id)
        if not backup.file_path or not os.path.exists(backup.file_path):
            logger.warning("backup file missing on disk: %s", backup.file_path)
            raise HTTPException(
                status_code=404, detail="Backup file not found on server"
            )

        # Re-validate the archive on read — an on-disk file could have been
        # tampered with or truncated since upload.
        inspect_backup_zip(backup.file_path)

        backup_dir = _backup_dir()
        temp_dir = os.path.join(backup_dir, f"prepare_{self.user.id}")
        os.makedirs(temp_dir, exist_ok=True)
        try:
            with zipfile.ZipFile(backup.file_path, "r") as zip_ref:
                zip_ref.extract("data.json", temp_dir)
            data_file = os.path.join(temp_dir, "data.json")
            if not os.path.exists(data_file):
                raise HTTPException(
                    status_code=400, detail="Backup is missing data.json"
                )
            with open(data_file) as f:
                backup_data = json.load(f)
            if not isinstance(backup_data, dict) or "items" not in backup_data:
                raise HTTPException(
                    status_code=400, detail="Backup data structure is invalid"
                )
            return backup, backup_data
        except KeyError:
            raise HTTPException(status_code=400, detail="Backup is missing data.json")
        finally:
            if os.path.exists(temp_dir):
                shutil.rmtree(temp_dir, ignore_errors=True)

    # -- upload -------------------------------------------------------------

    def upload(self, filename: str, source_path: str) -> models.Backup:
        """Accept a pre-saved zip file on disk as a restorable backup."""
        if not filename or not filename.lower().endswith(".zip"):
            raise HTTPException(
                status_code=400,
                detail="Invalid file format. Only .zip files are allowed.",
            )

        # Move the staged file to a server-named final location. The client's
        # filename is kept only as a display label (basename, no path parts)
        # so it can never address another file or another user's archive.
        display_name = _safe_display_name(filename)
        backup_dir = _backup_dir()
        final_path = os.path.join(
            backup_dir, f"upload_{self.user.id}_{uuid.uuid4().hex}.zip"
        )
        shutil.move(source_path, final_path)

        temp_dir = os.path.join(backup_dir, f"upload_{self.user.id}")
        try:
            inspect_backup_zip(final_path)

            os.makedirs(temp_dir, exist_ok=True)
            with zipfile.ZipFile(final_path, "r") as zip_ref:
                zip_ref.extractall(temp_dir)

            data_file = os.path.join(temp_dir, "data.json")
            if not os.path.exists(data_file):
                raise HTTPException(
                    status_code=400,
                    detail="Invalid backup file: missing data.json",
                )
            with open(data_file) as f:
                backup_data = json.load(f)
            if not isinstance(backup_data, dict) or "items" not in backup_data:
                raise HTTPException(
                    status_code=400, detail="Invalid backup data structure"
                )

            item_count = len(backup_data["items"])
            image_count = sum(
                len(item.get("images", [])) for item in backup_data["items"]
            )

            backup = models.Backup(
                owner_id=self.user.id,
                filename=display_name,
                file_path=final_path,
                size_bytes=os.path.getsize(final_path),
                item_count=item_count,
                image_count=image_count,
                status="completed",
            )
            self.db.add(backup)
            self.db.commit()
            self.db.refresh(backup)
            return backup
        except HTTPException:
            if os.path.exists(final_path):
                os.remove(final_path)
            raise
        except json.JSONDecodeError:
            if os.path.exists(final_path):
                os.remove(final_path)
            raise HTTPException(
                status_code=400, detail="Backup data.json is not valid JSON"
            )
        except Exception:
            logger.exception("error processing uploaded backup")
            if os.path.exists(final_path):
                os.remove(final_path)
            raise HTTPException(status_code=500, detail="Error processing backup file")
        finally:
            if os.path.exists(temp_dir):
                shutil.rmtree(temp_dir, ignore_errors=True)

    # -- delete / download --------------------------------------------------

    def delete(self, backup_id: str) -> None:
        backup = self._owned_backup(backup_id)
        if backup.file_path and os.path.exists(backup.file_path):
            try:
                os.remove(backup.file_path)
            except OSError as exc:
                logger.warning("could not remove backup file: %s", exc)
        self.db.delete(backup)
        self.db.commit()

    def get_download_path(self, backup_id: str) -> tuple[models.Backup, Path]:
        backup = self._owned_backup(backup_id)
        if not backup.file_path or not os.path.exists(backup.file_path):
            logger.warning("backup file missing on disk: %s", backup.file_path)
            raise HTTPException(status_code=404, detail="Backup file not found")
        if not os.access(backup.file_path, os.R_OK):
            logger.error("backup file not readable: %s", backup.file_path)
            raise HTTPException(status_code=500, detail="Backup file is not readable")
        return backup, Path(backup.file_path)
