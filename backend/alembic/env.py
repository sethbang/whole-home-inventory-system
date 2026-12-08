import sys
from logging.config import fileConfig
from pathlib import Path

from sqlalchemy import engine_from_config, pool

from alembic import context

backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from app import models  # noqa: F401,E402  (ensure models are imported for autogenerate)
from app.database import SQLALCHEMY_DATABASE_URL, Base  # noqa: E402
from app.fts import alembic_include_object  # noqa: E402

config = context.config

# A caller (the pytest conftest) can hand us an open connection via
# ``config.attributes["connection"]``; we then migrate that connection and
# leave its URL and the caller's logging setup alone.
_injected_connection = config.attributes.get("connection")

if _injected_connection is None:
    config.set_main_option("sqlalchemy.url", SQLALCHEMY_DATABASE_URL)
    if config.config_file_name is not None:
        fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        include_object=alembic_include_object,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    if _injected_connection is not None:
        context.configure(
            connection=_injected_connection,
            target_metadata=target_metadata,
            include_object=alembic_include_object,
        )
        with context.begin_transaction():
            context.run_migrations()
        return

    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=alembic_include_object,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
