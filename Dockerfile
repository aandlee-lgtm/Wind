FROM python:3.13-slim
WORKDIR /app
COPY hrw hrw
COPY web web
COPY tools tools
COPY start.sh .
RUN useradd --system --user-group hrw
ENV HRW_HOST=0.0.0.0 HRW_PORT=8787 HRW_DATA_DIR=/data PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
VOLUME /data
EXPOSE 8787
HEALTHCHECK CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8787/healthz',timeout=3)"
CMD ["sh", "start.sh"]
