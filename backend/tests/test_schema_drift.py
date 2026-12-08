"""Guard against drift between ``app.models`` and the Alembic migrations.

The session test schema is built by ``alembic upgrade head`` (see
``conftest.engine``), so tests run against the schema production actually
has. These tests then check that the models describe that schema exactly,
the same comparison ``alembic check`` makes, on whichever dialect the suite
runs against (SQLite locally, SQLite + Postgres in CI).
"""

from __future__ import annotations

import uuid

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError

from app import models
from app.fts import alembic_include_object as include_object
from app.utctime import utcnow


def test_session_schema_is_built_by_migrations(engine):
    """The budget guard's race handling needs this unique index to exist."""
    indexes = {ix["name"]: ix for ix in inspect(engine).get_indexes("llm_usage")}
    assert "ix_llm_usage_user_date_feature" in indexes
    assert indexes["ix_llm_usage_user_date_feature"]["unique"]


def test_models_match_migrations(engine):
    with engine.connect() as conn:
        ctx = MigrationContext.configure(
            conn, opts={"include_object": include_object, "compare_type": True}
        )
        diffs = compare_metadata(ctx, models.Base.metadata)
    assert diffs == [], f"models.py and migrations disagree: {diffs}"


def test_llm_usage_rejects_duplicate_day_feature_row(db_session, user):
    day = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    for _ in range(2):
        db_session.add(
            models.LLMUsage(
                id=uuid.uuid4(), user_id=user.id, usage_date=day, feature="vision"
            )
        )
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()
