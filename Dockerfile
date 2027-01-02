FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp/grove
WORKDIR /opt/grove
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --system --uid 10001 --no-create-home grove
COPY app.py LICENSE ./
COPY research/ research/
COPY web/ web/
USER grove
EXPOSE 8891
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8891/',timeout=3).read()"
CMD ["python", "app.py", "--container"]
