import base64
import os
from pathlib import Path


if __name__ == "__main__":
    encoded_ca = os.getenv("SUPABASE_CA_CERT_B64")
    if encoded_ca:
        Path("/tmp/supabase-ca.crt").write_bytes(base64.b64decode(encoded_ca, validate=True))
    bind = f"0.0.0.0:{os.getenv('PORT', '8000')}"
    os.execvp("gunicorn", ["gunicorn", "config.wsgi:application", "--bind", bind])
