# Imagem única (interface + API) para o serviço "App" do Easypanel.
# Precisa de um PostgreSQL separado (serviço Postgres do Easypanel) informado em DATABASE_URL.
FROM node:22-alpine AS interface
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STATIC_DIR=/app/static TZ=America/Sao_Paulo
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=interface /web/dist ./static
RUN useradd -r -u 10001 hgb && chown -R hgb /app
USER hgb
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*'"]
