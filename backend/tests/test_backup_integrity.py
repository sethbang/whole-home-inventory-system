"""Data-integrity tests for backup/restore and CSV/JSON export -> import.

Regression guards for findings from the 2026-12 review:

* Backups dropped ``barcode``, the pricing-estimate columns and the
  original timestamps, and restored images had no thumbnails.
* Restore deleted every item, then restored what it could and still
  reported success; a failure midway left the inventory half-replaced.
* Restore left the replaced items' image files behind in ``UPLOAD_DIR``.
* CSV import turned blank cells into NaN (so every row with an empty date
  failed) and stripped leading zeros from barcodes.
* One malformed import row could 500 the whole import.
"""

from __future__ import annotations

import io
import json
import os
import uuid
import zipfile
from datetime import datetime

import pytest
from PIL import Image

from app import models
from app.rate_limit import limiter
from app.utctime import utcnow

# Every Item column except the server-owned keys. Derived from the table so
# a column added later fails the round-trip test until backups carry it.
ITEM_COLUMNS = [
    c.name for c in models.Item.__table__.columns if c.name not in {"id", "owner_id"}
]


@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


def _jpeg_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (16, 16), (30, 160, 90)).save(buf, format="JPEG")
    return buf.getvalue()


def _full_item(user) -> models.Item:
    return models.Item(
        owner_id=user.id,
        name="Espresso machine",
        category="Kitchen",
        location="Counter",
        brand="Brewco",
        model_number="BX-9",
        serial_number="SN-0001",
        barcode="012345678905",
        purchase_date=datetime(2021, 3, 4, 0, 0),
        purchase_price=499.5,
        current_value=350.0,
        warranty_expiration=datetime(2024, 3, 4, 0, 0),
        notes="Descale monthly",
        custom_fields={"user_defined": {"color": "steel"}},
        created_at=datetime(2021, 3, 5, 12, 30),
        updated_at=datetime(2022, 1, 1, 9, 0),
        estimated_value_low=280.0,
        estimated_value_median=320.0,
        estimated_value_high=360.0,
        price_last_checked=datetime(2026, 11, 1, 8, 0),
        price_provider="ebay",
    )


def _columns(item: models.Item) -> dict:
    return {c: getattr(item, c) for c in ITEM_COLUMNS}


def _owned_items(db_session, user) -> list[models.Item]:
    db_session.expire_all()
    return (
        db_session.query(models.Item)
        .filter(models.Item.owner_id == user.id)
        .order_by(models.Item.name)
        .all()
    )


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


def _upload(client, auth_headers, data: bytes) -> str:
    resp = client.post(
        "/api/backups/upload",
        files={"file": ("b.zip", data, "application/zip")},
        headers=auth_headers,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["id"]


def _restore(client, auth_headers, backup_id: str, confirm: int):
    return client.post(
        f"/api/backups/{backup_id}/restore?dry_run=false",
        headers=auth_headers,
        json={"confirm_item_count": confirm},
    )


def _legacy_item(name: str, **overrides) -> dict:
    """An item in the pre-3.3.3 data.json shape (no barcode/pricing keys)."""
    item = {
        "name": name,
        "category": "C",
        "location": "L",
        "brand": None,
        "model_number": None,
        "serial_number": None,
        "purchase_date": None,
        "purchase_price": None,
        "current_value": None,
        "warranty_expiration": None,
        "notes": None,
        "custom_fields": None,
        "created_at": "2020-01-02T03:04:05",
        "updated_at": "2020-01-02T03:04:05",
        "images": [],
    }
    item.update(overrides)
    return item


# ---------------------------------------------------------------------------
# Backup -> restore round trip
# ---------------------------------------------------------------------------


def test_backup_round_trip_preserves_every_item_column(
    client, auth_headers, user, db_session
):
    db_session.add(_full_item(user))
    db_session.commit()
    [original] = _owned_items(db_session, user)
    before = _columns(original)

    created = client.post("/api/backups", headers=auth_headers)
    assert created.status_code == 200, created.text

    resp = _restore(client, auth_headers, created.json()["id"], confirm=1)
    assert resp.status_code == 200, resp.text

    [restored] = _owned_items(db_session, user)
    assert _columns(restored) == before


def test_restore_accepts_backups_made_before_new_fields(
    client, auth_headers, user, db_session
):
    backup_id = _upload(client, auth_headers, _zip([_legacy_item("old")]))

    resp = _restore(client, auth_headers, backup_id, confirm=0)
    assert resp.status_code == 200, resp.text

    [item] = _owned_items(db_session, user)
    assert item.name == "old"
    assert item.barcode is None
    assert item.estimated_value_median is None
    assert item.created_at == datetime(2020, 1, 2, 3, 4, 5)


def test_restore_generates_thumbnails_for_restored_images(
    client, auth_headers, user, db_session
):
    archive = _zip(
        [_legacy_item("photo", images=[{"filename": "a.jpg"}])],
        extra_files={"images/a.jpg": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive)

    resp = _restore(client, auth_headers, backup_id, confirm=0)
    assert resp.status_code == 200, resp.text

    [item] = _owned_items(db_session, user)
    [image] = item.images
    assert image.thumbnail_path
    thumb = os.path.join(
        os.environ["UPLOAD_DIR"], os.path.basename(image.thumbnail_path)
    )
    assert os.path.exists(thumb)


# ---------------------------------------------------------------------------
# Restore is all-or-nothing
# ---------------------------------------------------------------------------


def _seed_existing(db_session, user) -> list[str]:
    for name in ("keep-a", "keep-b"):
        db_session.add(
            models.Item(owner_id=user.id, name=name, category="C", location="L")
        )
    db_session.commit()
    return ["keep-a", "keep-b"]


def test_restore_with_invalid_item_changes_nothing(
    client, auth_headers, user, db_session
):
    existing = _seed_existing(db_session, user)
    upload_dir = os.environ["UPLOAD_DIR"]
    files_before = set(os.listdir(upload_dir))
    archive = _zip(
        [
            _legacy_item("fine", images=[{"filename": "a.jpg"}]),
            _legacy_item("broken", purchase_date="not-a-date"),
        ],
        extra_files={"images/a.jpg": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive)

    resp = _restore(client, auth_headers, backup_id, confirm=2)

    assert resp.status_code == 400, resp.text
    assert "broken" in resp.json()["detail"]
    assert [i.name for i in _owned_items(db_session, user)] == existing
    assert set(os.listdir(upload_dir)) == files_before


def test_restore_failure_midway_rolls_back_and_removes_new_files(
    client, auth_headers, user, db_session, monkeypatch
):
    from app.services.backups import BackupService

    existing = _seed_existing(db_session, user)
    upload_dir = os.environ["UPLOAD_DIR"]
    files_before = set(os.listdir(upload_dir))
    archive = _zip(
        [
            _legacy_item("one", images=[{"filename": "a.jpg"}]),
            _legacy_item("two", images=[{"filename": "b.jpg"}]),
        ],
        extra_files={"images/a.jpg": _jpeg_bytes(), "images/b.jpg": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive)

    real = BackupService._restore_image_file
    calls = {"n": 0}

    def flaky(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 2:
            raise OSError("disk full")
        return real(*args, **kwargs)

    monkeypatch.setattr(BackupService, "_restore_image_file", staticmethod(flaky))

    resp = _restore(client, auth_headers, backup_id, confirm=2)

    assert resp.status_code == 500
    assert [i.name for i in _owned_items(db_session, user)] == existing
    assert set(os.listdir(upload_dir)) == files_before


def test_restore_removes_replaced_items_image_files(
    client, auth_headers, user, db_session
):
    upload_dir = os.environ["UPLOAD_DIR"]
    old_name = f"old_{uuid.uuid4().hex}.jpg"
    old_thumb = f"thumb_{os.path.splitext(old_name)[0]}.webp"
    for name in (old_name, old_thumb):
        with open(os.path.join(upload_dir, name), "wb") as fh:
            fh.write(b"old")
    item = models.Item(owner_id=user.id, name="old", category="C", location="L")
    db_session.add(item)
    db_session.flush()
    db_session.add(
        models.ItemImage(
            item_id=item.id, filename=old_name, file_path=f"uploads/{old_name}"
        )
    )
    db_session.commit()

    backup_id = _upload(client, auth_headers, _zip([_legacy_item("new")]))
    resp = _restore(client, auth_headers, backup_id, confirm=1)

    assert resp.status_code == 200, resp.text
    assert not os.path.exists(os.path.join(upload_dir, old_name))
    assert not os.path.exists(os.path.join(upload_dir, old_thumb))


# ---------------------------------------------------------------------------
# Export -> import
# ---------------------------------------------------------------------------


def _export_then_wipe(client, auth_headers, user, db_session, fmt: str) -> bytes:
    resp = client.get(f"/api/items/export/data?format={fmt}", headers=auth_headers)
    assert resp.status_code == 200, resp.text
    for item in _owned_items(db_session, user):
        db_session.delete(item)
    db_session.commit()
    return resp.content


def _import(client, auth_headers, filename: str, content: bytes):
    return client.post(
        "/api/items/import",
        files={"file": (filename, content, "application/octet-stream")},
        headers=auth_headers,
    )


def test_csv_round_trip_keeps_blank_fields_and_barcode_zeros(
    client, auth_headers, user, db_session
):
    db_session.add(
        models.Item(
            owner_id=user.id,
            name="Lamp",
            category="Lighting",
            location="Den",
            barcode="012345678905",
            custom_fields={"user_defined": {"bulb": "E26"}},
        )
    )
    db_session.commit()

    csv_bytes = _export_then_wipe(client, auth_headers, user, db_session, "csv")
    resp = _import(client, auth_headers, "items.csv", csv_bytes)

    assert resp.status_code == 200, resp.text
    assert resp.json()["items_imported"] == 1, resp.json()
    [item] = _owned_items(db_session, user)
    assert item.barcode == "012345678905"
    assert item.purchase_date is None
    assert item.warranty_expiration is None
    assert item.notes is None
    assert item.brand is None
    assert item.purchase_price is None
    assert item.custom_fields == {"user_defined": {"bulb": "E26"}}


def test_import_reports_bad_rows_and_keeps_good_ones(
    client, auth_headers, user, db_session
):
    rows = [
        {"name": "good", "category": "C", "location": "L", "purchase_price": 12.5},
        {
            "name": "bad-price",
            "category": "C",
            "location": "L",
            "purchase_price": "abc",
        },
        "not-an-object",
        {"name": "bad-date", "category": "C", "location": "L", "purchase_date": "x"},
    ]
    resp = _import(client, auth_headers, "items.json", json.dumps(rows).encode())

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["items_imported"] == 1
    assert len(body["errors"]) == 3
    assert [i.name for i in _owned_items(db_session, user)] == ["good"]


# ---------------------------------------------------------------------------
# Restore must accept anything the app itself can store
# ---------------------------------------------------------------------------


def test_items_without_category_or_location_survive_backup_and_restore(
    client, auth_headers, user, db_session
):
    rows = [{"name": "bare"}, {"name": "blank", "category": "", "location": ""}]
    resp = _import(client, auth_headers, "items.json", json.dumps(rows).encode())
    assert resp.json()["items_imported"] == 2, resp.json()

    created = client.post("/api/backups", headers=auth_headers)
    assert created.status_code == 200, created.text
    resp = _restore(client, auth_headers, created.json()["id"], confirm=2)

    assert resp.status_code == 200, resp.text
    items = _owned_items(db_session, user)
    assert [(i.name, i.category, i.location) for i in items] == [
        ("bare", None, None),
        ("blank", None, None),
    ]


def test_restore_tolerates_legacy_value_types(client, auth_headers, user, db_session):
    """Pre-validation imports could store numbers as text and vice versa."""
    archive = _zip(
        [
            _legacy_item(
                "legacy",
                barcode=12345,
                purchase_price="499",
                custom_fields=["old", "list", "shape"],
            )
        ]
    )
    backup_id = _upload(client, auth_headers, archive)

    resp = _restore(client, auth_headers, backup_id, confirm=0)

    assert resp.status_code == 200, resp.text
    [item] = _owned_items(db_session, user)
    assert item.barcode == "12345"
    assert item.purchase_price == 499.0
    assert item.custom_fields == ["old", "list", "shape"]


def test_worker_restore_of_invalid_backup_fails_cleanly(
    client, auth_headers, user, db_session, testing_session_local
):
    """NAS deployments always restore in the ARQ worker; same contract."""
    import asyncio
    from unittest.mock import patch

    from app.jobs.tasks import backups as backups_task

    existing = _seed_existing(db_session, user)
    archive = _zip([_legacy_item("broken", purchase_date="not-a-date")])
    backup_id = _upload(client, auth_headers, archive)

    with patch.object(backups_task, "SessionLocal", testing_session_local):
        result = asyncio.run(
            backups_task.backup_restore(
                ctx={},
                user_id=str(user.id),
                backup_id=backup_id,
                confirm_item_count=2,
            )
        )

    assert result["ok"] is False
    assert result["status_code"] == 400
    assert "broken" in result["error"]
    assert [i.name for i in _owned_items(db_session, user)] == existing


def test_restore_keeps_image_files_still_used_by_another_user(
    client, auth_headers, user, db_session
):
    """Pre-3.3.2 restores reused archive filenames, so rows can share a file."""
    upload_dir = os.environ["UPLOAD_DIR"]
    shared = f"shared_{uuid.uuid4().hex}.jpg"
    with open(os.path.join(upload_dir, shared), "wb") as fh:
        fh.write(b"shared")

    other = models.User(
        email="other@example.com", username="other", hashed_password="x"
    )
    db_session.add(other)
    db_session.flush()
    for owner in (user, other):
        item = models.Item(owner_id=owner.id, name="dup", category="C", location="L")
        db_session.add(item)
        db_session.flush()
        db_session.add(
            models.ItemImage(
                item_id=item.id, filename=shared, file_path=f"uploads/{shared}"
            )
        )
    db_session.commit()

    backup_id = _upload(client, auth_headers, _zip([_legacy_item("new")]))
    resp = _restore(client, auth_headers, backup_id, confirm=1)

    assert resp.status_code == 200, resp.text
    assert os.path.exists(os.path.join(upload_dir, shared))


@pytest.mark.parametrize(
    "custom_fields", [[1, 2], 5, "[1,2]", "5", "not json", {"a": {"b": 1}}]
)
def test_import_odd_custom_fields_never_500s(
    client, auth_headers, user, db_session, custom_fields
):
    rows = [
        {
            "name": "odd",
            "category": "C",
            "location": "L",
            "custom_fields": custom_fields,
        },
        {"name": "plain", "category": "C", "location": "L"},
    ]
    resp = _import(client, auth_headers, "items.json", json.dumps(rows).encode())

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["items_imported"] + len(body["errors"] or []) == 2
    assert "plain" in [i.name for i in _owned_items(db_session, user)]


def test_partial_image_write_is_removed_when_restore_fails(
    client, auth_headers, user, db_session, monkeypatch
):
    import builtins

    from app.services import backups as backups_module

    existing = _seed_existing(db_session, user)
    upload_dir = os.environ["UPLOAD_DIR"]
    files_before = set(os.listdir(upload_dir))
    archive = _zip(
        [_legacy_item("one", images=[{"filename": "a.jpg"}])],
        extra_files={"images/a.jpg": _jpeg_bytes()},
    )
    backup_id = _upload(client, auth_headers, archive)

    class DiskFull:
        def __init__(self, fh):
            self._fh = fh

        def write(self, data):
            self._fh.write(data[:10])
            raise OSError("No space left on device")

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            self._fh.close()

    def fake_open(path, mode="r", *args, **kwargs):
        fh = builtins.open(path, mode, *args, **kwargs)  # noqa: SIM115
        if "w" in mode and os.path.realpath(str(path)).startswith(
            os.path.realpath(upload_dir)
        ):
            return DiskFull(fh)
        return fh

    monkeypatch.setattr(backups_module, "open", fake_open, raising=False)

    resp = _restore(client, auth_headers, backup_id, confirm=2)

    assert resp.status_code == 500
    assert [i.name for i in _owned_items(db_session, user)] == existing
    assert set(os.listdir(upload_dir)) == files_before


def test_cleanup_error_after_commit_still_reports_success(
    client, auth_headers, user, db_session, monkeypatch
):
    from app.services import backups as backups_module

    _seed_existing(db_session, user)
    backup_id = _upload(client, auth_headers, _zip([_legacy_item("new")]))

    def boom(_filename):
        raise RuntimeError("cleanup exploded")

    monkeypatch.setattr(backups_module, "remove_image_files_from_disk", boom)
    item = _owned_items(db_session, user)[0]
    db_session.add(
        models.ItemImage(item_id=item.id, filename="x.jpg", file_path="uploads/x.jpg")
    )
    db_session.commit()

    resp = _restore(client, auth_headers, backup_id, confirm=2)

    assert resp.status_code == 200, resp.text
    assert [i.name for i in _owned_items(db_session, user)] == ["new"]
