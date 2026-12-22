FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY static ./static
ENV PYTHONUNBUFFERED=1 DB_PATH=/tmp/niramaya.db
EXPOSE 8080
# The sandbox injects PORT; default 8080. Data lives in the container and is rebuilt from the seed on start.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
