# syntax=docker/dockerfile:1.6
# ---------------------------------------------------------------------------
# Stage 1 — build the virtualenv with pinned deps.
# ---------------------------------------------------------------------------
FROM python:3.11-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

WORKDIR /build
COPY requirements.txt .
# Python 3.11's venv seeds an old setuptools whose vendored jaraco.context
# and wheel carry HIGH CVEs (Trivy); 84+ vendors patched copies.
RUN pip install --upgrade "setuptools>=84" \
    && pip install -r requirements.txt

# ---------------------------------------------------------------------------
# Stage 2 — runtime. Non-root, minimal deps, healthcheck.
# ---------------------------------------------------------------------------
FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH"

# curl is needed by HEALTHCHECK; everything else is in the venv.
# `apt-get upgrade` pulls Debian security fixes that land before the
# python:*-slim tag is rebuilt (e.g. zlib1g CVE-2026-85091), so the Trivy
# gate doesn't fail on base-image lag.
# The base image's system setuptools has the same vendored-CVE problem as
# the venv's (see builder stage), so upgrade it here too.
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir --upgrade "setuptools>=84"

# Non-root runtime user. The compose file mounts uploads / backups / certs
# volumes which must be writable by uid 1000.
RUN groupadd --system --gid 1000 whis \
    && useradd --system --uid 1000 --gid 1000 --create-home whis

COPY --from=builder /opt/venv /opt/venv
WORKDIR /app
# Application code stays root-owned and read-only to the runtime user, so a
# file-write bug in the app can't be turned into code execution by replacing
# a module. Only the data directories (mounted as volumes in compose) are
# writable by uid 1000.
COPY . .
RUN mkdir -p /app/database /app/backend/uploads /app/backend/backups \
        /app/uploads /app/backups \
    && chown whis:whis /app/database /app/backend/uploads /app/backend/backups \
        /app/uploads /app/backups

USER whis

EXPOSE 27182

# Certs now come from a mounted volume (written by the frontend
# generate-certs.js flow in dev, or Caddy's ACME storage in prod).
# bootstrap.py checks they exist before handing off to uvicorn.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -kfsS https://localhost:27182/api/health || exit 1

CMD ["sh", "-c", "python scripts/bootstrap.py && exec uvicorn app.main:app --host 0.0.0.0 --port 27182 --ssl-keyfile certs/key.pem --ssl-certfile certs/cert.pem"]
