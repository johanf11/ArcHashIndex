FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app

COPY requirements.txt /app/collector/requirements.txt
RUN pip install --no-cache-dir -r /app/collector/requirements.txt

COPY . /app/collector/

RUN useradd --create-home --shell /usr/sbin/nologin collector \
    && chown -R collector:collector /app

USER collector

ENTRYPOINT ["python", "-m", "collector.main"]
