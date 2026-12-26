# Build only locked runtime dependencies. No model key is needed at build time.
FROM python:3.12-slim AS dependencies
WORKDIR /service
COPY --from=ghcr.io/astral-sh/uv:0.11.29 /uv /usr/local/bin/uv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache

FROM python:3.12-slim
WORKDIR /service
ENV PYTHONPATH=/service/src PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY --from=dependencies /service/.venv ./.venv
COPY src ./src
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
    CMD if [ -n "$PUMI_TLS_HOST" ]; then /service/.venv/bin/python -c 'from pumi.staging import probe; probe()'; else python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=2).close()"; fi
CMD ["/bin/sh", "-ec", "if [ -n \"$PUMI_TLS_HOST$RENDER\" ]; then exec /service/.venv/bin/python -m pumi.staging; fi; exec /service/.venv/bin/uvicorn pumi.main:app --host 0.0.0.0 --port 8000 --no-access-log"]
