# Imagem do Fut Raiz: Python com a API e os arquivos do site, rodando com uvicorn na porta 8000.
FROM python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && useradd --create-home --uid 10001 app
COPY backend ./backend
COPY frontend ./frontend
USER app
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"
CMD ["uvicorn","backend.app.main:app","--host","0.0.0.0","--port","8000"]
