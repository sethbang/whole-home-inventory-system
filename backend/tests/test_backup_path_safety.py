"""Path-safety regression tests for backup upload, restore, and image cleanup.

Covers three related bugs:

* ``POST /backups/upload`` used the client-supplied multipart filename as the
  on-disk path, so ``../`` names escaped ``BACKUP_DIR``, rejected uploads were
  left behind, and two uploads with the same name overwrote each other.
* Restore trusted ``images[].filename`` from ``data.json``, so a crafted
  archive could write outside ``UPLOAD_DIR`` or plant non-image files (HTML,
  JS) under the ``/uploads`` static mount.
* ``remove_image_files_from_disk`` joined the stored filename onto
  ``UPLOAD_DIR`` without a containment check.
"""

from __future__ import annotations

import io
import json
import os
import uuid
import zipfile

from PIL import Image

from app import models
from app.services.images import remove_image_files_from_disk
from app.utctime import utcnow


def _jpeg_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (200, 10, 10)).save(buf, format="JPEG")
    return buf.getvalue()


def _item(images=None, name="restored") -> dict:
    return {
        "name": name,
        "category": "C",
        "location": "L",
        "created_at": utcnow().isoformat(),
        "updated_at": utcnow().isoformat(),
        "images": images or [],
    }


def _zip(items, extra_files=None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "data.json",
            json.dumps({"items": items, "created_at": utcnow().isoformat()}),
        )
        for name, content in (extra_files or {}).items():
            zf.writestr(name, content)
    return buf.getvalue()


def _upload(client, auth_headers, data: bytes, filename: str):
    return client.post(
        "/api/backups/upload",
        files={"file": (filename, data, "application/zip")},
        headers=auth_headers,
    )


def _restore(client, auth_headers, backup_id: str, confirm: int = 0):
    return client.post(
        f"/api/backups/{backup_id}/restore?dry_run=false",
        headers=auth_headers,
        json={"confirm_item_count": confirm},
    )


def _owned_image_filenames(db_session, user) -> list[str]:
    db_session.expire_all()
    return [
        img.filename
        for img in db_session.query(models.ItemImage)
        .join(models.Item, models.Item.id == models.ItemImage.item_id)
        .filter(models.Item.owner_id == user.id)
        .all()
    ]


# ---------------------------------------------------------------------------
# Upload staging
# ---------------------------------------------------------------------------


def test_upload_traversal_filename_stays_inside_backup_dir(client, auth_headers):
    backup_dir = os.environ["BACKUP_DIR"]
    name = f"evil_{uuid.uuid4().hex}.zip"
    escaped = os.path.join(os.path.dirname(backup_dir), name)

    resp = _upload(client, auth_headers, _zip([]), f"../{name}")
    try:
        assert not os.path.exists(escaped), "upload escaped BACKUP_DIR"
        assert resp.status_code == 200, resp.text
        stored = resp.json()["file_path"]
        assert os.path.dirname(os.path.realpath(stored)) == os.path.realpath(
            backup_dir
        )
    finally:
        if os.path.exists(escaped):
            os.remove(escaped)


def test_upload_rejected_extension_leaves_no_file(client, auth_headers):
    backup_dir = os.environ["BACKUP_DIR"]
    name = f"payload_{uuid.uuid4().hex}.py"
    escaped = os.path.join(os.path.dirname(backup_dir), name)

    for filename in (name, f"../{name}"):
        resp = _upload(client, auth_headers, b"print('pwned')\n", filename)
        assert resp.status_code == 400

    try:
        assert not os.path.exists(os.path.join(backup_dir, name))
        assert not os.path.exists(escaped)
    finally:
        if os.path.exists(escaped):
            os.remove(escaped)


def test_upload_same_filename_twice_keeps_both_archives(client, auth_headers):
    first = _upload(client, auth_headers, _zip([_item(name="a")]), "backup.zip")
    second = _upload(client, auth_headers, _zip([_item(name="b")]), "backup.zip")
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text

    path_a = first.json()["file_path"]
    path_b = second.json()["file_path"]
    assert path_a != path_b
    assert os.path.exists(path_a) and os.path.exists(path_b)


# ---------------------------------------------------------------------------
# Restore: image filenames from data.json are untrusted
# ---------------------------------------------------------------------------


def test_restore_traversal_image_filename_stays_inside_upload_dir(
    client, auth_headers, user, db_session
):
    upload_dir = os.environ["UPLOAD_DIR"]
    name = f"escape_{uuid.uuid4().hex}.jpg"
    escaped = os.path.join(os.path.dirname(upload_dir), name)
    # zipfile.extractall strips ".." from member names, so put the payload
    # at the archive root: images/../<name> then resolves to it on extract
    # (the kernel needs images/ to exist to walk through it).
    archive = _zip(
        [_item(images=[{"filename": f"../{name}"}])],
        extra_files={name: _jpeg_bytes(), "images/decoy.jpg": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive, "t.zip").json()["id"]

    resp = _restore(client, auth_headers, backup_id)
    try:
        assert resp.status_code == 200, resp.text
        assert not os.path.exists(escaped), "restore wrote outside UPLOAD_DIR"
        for filename in _owned_image_filenames(db_session, user):
            assert os.path.basename(filename) == filename
    finally:
        if os.path.exists(escaped):
            os.remove(escaped)


def test_restore_rejects_non_image_payload(client, auth_headers, user, db_session):
    upload_dir = os.environ["UPLOAD_DIR"]
    name = f"xss_{uuid.uuid4().hex}.html"
    html = b"<script>alert(localStorage.token)</script>"
    archive = _zip(
        [_item(images=[{"filename": name}])],
        extra_files={f"images/{name}": html},
    )
    backup_id = _upload(client, auth_headers, archive, "t.zip").json()["id"]

    resp = _restore(client, auth_headers, backup_id)
    assert resp.status_code == 200, resp.text
    assert not os.path.exists(os.path.join(upload_dir, name))
    assert _owned_image_filenames(db_session, user) == []
    assert resp.json()["images_restored"] == 0


def test_restore_does_not_overwrite_existing_upload(
    client, auth_headers, user, db_session
):
    """Another user's file with the same name must survive a restore."""
    upload_dir = os.environ["UPLOAD_DIR"]
    name = f"shared_{uuid.uuid4().hex}.jpg"
    victim = os.path.join(upload_dir, name)
    with open(victim, "wb") as fh:
        fh.write(b"victim-bytes")

    archive = _zip(
        [_item(images=[{"filename": name}])],
        extra_files={f"images/{name}": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive, "t.zip").json()["id"]

    resp = _restore(client, auth_headers, backup_id)
    assert resp.status_code == 200, resp.text
    assert resp.json()["images_restored"] == 1
    with open(victim, "rb") as fh:
        assert fh.read() == b"victim-bytes"

    [restored] = _owned_image_filenames(db_session, user)
    assert restored != name
    with open(os.path.join(upload_dir, restored), "rb") as fh:
        assert fh.read() == _jpeg_bytes()


# ---------------------------------------------------------------------------
# Disk cleanup containment
# ---------------------------------------------------------------------------


def test_remove_image_files_refuses_paths_outside_upload_dir():
    upload_dir = os.environ["UPLOAD_DIR"]
    outside = os.path.join(
        os.path.dirname(upload_dir), f"keep_{uuid.uuid4().hex}.jpg"
    )
    with open(outside, "wb") as fh:
        fh.write(b"keep")
    try:
        remove_image_files_from_disk(f"../{os.path.basename(outside)}")
        remove_image_files_from_disk(outside)
        assert os.path.exists(outside)
    finally:
        if os.path.exists(outside):
            os.remove(outside)
