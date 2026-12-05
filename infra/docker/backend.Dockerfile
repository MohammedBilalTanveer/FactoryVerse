# FactoryVerse backend (FastAPI). Build context: repository root.
#   docker build -f infra/docker/backend.Dockerfile -t factoryverse-backend .
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY backend backend
COPY data data
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
    && useradd --system --uid 10001 --home-dir /app factoryverse \
    && mkdir -p /var/lib/factoryverse/knowledge \
    && chown -R factoryverse /var/lib/factoryverse \
    && chmod +x /usr/local/bin/docker-entrypoint.sh
USER factoryverse
WORKDIR /app/backend
ENV KNOWLEDGE_STORAGE_DIR=/var/lib/factoryverse/knowledge BACKEND_HOST=0.0.0.0 BACKEND_PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=6 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/ready', timeout=4).status==200 else 1)"
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
