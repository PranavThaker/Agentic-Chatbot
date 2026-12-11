# Builds the whole app as one image: the React frontend is compiled in the
# first stage, then FastAPI serves it together with the API.
#
#   docker build -t agentic-chatbot .
#   docker run --env-file .env -p 8000:8000 agentic-chatbot
#
# Secrets are never baked in: pass them at run time (--env-file or the host's
# environment settings). .dockerignore keeps .env out of the image.

# ---- Stage 1: build the frontend -------------------------------------------
FROM node:22-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: the Python app -----------------------------------------------
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    FASTEMBED_CACHE_PATH=/app/.cache/fastembed
WORKDIR /app

COPY requirements.txt ./
RUN pip install -r requirements.txt

# Download the embedding model now so the first PDF upload is not slow
RUN python -c "from fastembed import TextEmbedding; TextEmbedding('sentence-transformers/all-MiniLM-L6-v2')"

COPY *.py ./
COPY --from=frontend /frontend/dist ./frontend/dist

# Do not run as root
RUN useradd --create-home app && chown -R app /app
USER app

# Hosts like Render set $PORT. One worker only: rate limits live in memory.
EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000}"]
