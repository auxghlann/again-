FROM python:3.11-slim

# Runtime libraries required by mssql-python's bundled ODBC binaries
RUN apt-get update && apt-get install -y --no-install-recommends \
    libltdl7 \
    libkrb5-3 \
    libgssapi-krb5-2 \
    && rm -rf /var/lib/apt/lists/*

# Install uv from official binary image
COPY --from=ghcr.io/astral-sh/uv:latest /uv /bin/uv

# Keep Linux container venv outside /app/backend so the bind mount never overwrites host .venv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv

WORKDIR /app

# Install dependencies first for efficient layer caching
COPY backend/pyproject.toml backend/
RUN cd backend && uv sync --no-dev

# Copy application source code
COPY backend/ backend/

ENV PYTHONUNBUFFERED=1

EXPOSE 8000

CMD ["uv", "run", "--project", "backend", "uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
