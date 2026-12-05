FROM python:3.14-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN useradd --system --create-home app
COPY . .
USER app
EXPOSE 8000
CMD ["python", "config/serve.py"]
