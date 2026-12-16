import os
from urllib.parse import parse_qs, unquote, urlsplit

from django.core.exceptions import ImproperlyConfigured

ENVIRONMENT = os.getenv("APP_ENV", "production")
if ENVIRONMENT not in {"development", "test", "staging", "production"}:
    raise ImproperlyConfigured("Invalid APP_ENV.")
LOCAL = ENVIRONMENT in {"development", "test"}
DEBUG = ENVIRONMENT == "development"
STAGED_CHECKOUT_ENABLED = LOCAL or (ENVIRONMENT == "staging" and os.getenv("STAGED_CHECKOUT_ENABLED") == "1")
CHECKOUT_PAUSED = os.getenv("CHECKOUT_PAUSED") == "1"
WORKER_STALE_SECONDS = int(os.getenv("WORKER_STALE_SECONDS", "60"))
OPERATIONS_BACKLOG_SECONDS = int(os.getenv("OPERATIONS_BACKLOG_SECONDS", "300"))
# The collection hub farms deliver to. Unset, the app does not show farm-to-hub distances.
PROCUREMENT_HUB_NAME = os.getenv("PROCUREMENT_HUB_NAME", "").strip()
_hub_location = os.getenv("PROCUREMENT_HUB_LOCATION", "").strip()
PROCUREMENT_HUB_LOCATION = None
if _hub_location:
    try:
        PROCUREMENT_HUB_LOCATION = tuple(float(part) for part in _hub_location.split(","))
    except ValueError:
        PROCUREMENT_HUB_LOCATION = ()
    if len(PROCUREMENT_HUB_LOCATION) != 2:
        raise ImproperlyConfigured("PROCUREMENT_HUB_LOCATION must be 'latitude,longitude'.")
PROCUREMENT_RADIUS_KM = int(os.getenv("PROCUREMENT_RADIUS_KM", "50"))
# Largest photo or PDF a farmer can upload, after the app shrinks photos in the browser.
SUPPLIER_UPLOAD_MAX_BYTES = 5 * 1024 * 1024
if WORKER_STALE_SECONDS <= 0 or OPERATIONS_BACKLOG_SECONDS <= 0:
    raise ImproperlyConfigured("Operations alert thresholds must be positive.")
# Hosted rehearsals can opt in to the sandbox payment simulator and notification outbox. Production never can.
SANDBOX_INTEGRATIONS_ENABLED = ENVIRONMENT == "staging" and os.getenv("SANDBOX_INTEGRATIONS_ENABLED") == "1"
PAYMENT_SIMULATION_ENABLED = LOCAL or SANDBOX_INTEGRATIONS_ENABLED
NOTIFICATION_SIMULATION_ENABLED = LOCAL or SANDBOX_INTEGRATIONS_ENABLED
SIMULATED_PAYMENT_WEBHOOK_SECRET = os.getenv("SIMULATED_PAYMENT_WEBHOOK_SECRET", "")
if SANDBOX_INTEGRATIONS_ENABLED and len(SIMULATED_PAYMENT_WEBHOOK_SECRET) < 32:
    raise ImproperlyConfigured("Staging sandbox integrations need a SIMULATED_PAYMENT_WEBHOOK_SECRET of at least 32 characters.")
# Razorpay takes over new payments once its keys are set; the simulator stays for local and sandbox use.
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "").strip()
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "").strip()
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()
RAZORPAY_ENABLED = bool(RAZORPAY_KEY_ID)
if RAZORPAY_ENABLED and (not RAZORPAY_KEY_SECRET or len(RAZORPAY_WEBHOOK_SECRET) < 16):
    raise ImproperlyConfigured("Razorpay needs RAZORPAY_KEY_SECRET and a RAZORPAY_WEBHOOK_SECRET of at least 16 characters.")
if ENVIRONMENT == "production" and RAZORPAY_KEY_ID.startswith("rzp_test_"):
    raise ImproperlyConfigured("Production must not use Razorpay test keys.")
if ENVIRONMENT != "production" and RAZORPAY_KEY_ID.startswith("rzp_live_"):
    raise ImproperlyConfigured("Only production may use Razorpay live keys.")
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY") or (
    "local-development-key-not-for-deployed-environments" if LOCAL else ""
)
ALLOWED_HOSTS = os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1" if LOCAL else "").split(",")
CSRF_TRUSTED_ORIGINS = list(filter(None, os.getenv("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",")))
CSRF_FAILURE_VIEW = "accounts.views.csrf_failure"
AUTH0_DOMAIN = os.getenv("AUTH0_DOMAIN", "").strip().removesuffix("/")
AUTH0_AUDIENCE = os.getenv("AUTH0_AUDIENCE", "").strip()
if not LOCAL and (len(SECRET_KEY) < 50 or not any(ALLOWED_HOSTS) or "*" in ALLOWED_HOSTS):
    raise ImproperlyConfigured("Set a strong secret key and explicit allowed hosts.")

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "rest_framework",
    "accounts",
    "suppliers",
    "procurement",
    "inventory",
    "catalog",
    "communities",
    "orders",
    "campaigns",
    "payments",
    "notifications",
    "fulfillment",
    "settlements",
    "reporting",
    "operations",
    "residents",
    "farmers",
    "logistics",
]
AUTH_USER_MODEL = "accounts.User"
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
]

IN_APP_NOTIFICATIONS = os.getenv("IN_APP_NOTIFICATIONS") == "1"
VERIFIED_COLLECTION = os.getenv("VERIFIED_COLLECTION") == "1"
COLLECTION_SECRET = os.getenv("COLLECTION_SECRET", "")
if VERIFIED_COLLECTION and not COLLECTION_SECRET:
    raise ImproperlyConfigured("Set COLLECTION_SECRET to enable verified collection.")

database_url = os.getenv("DATABASE_URL")
if not database_url:
    raise ImproperlyConfigured("Set the backend DATABASE_URL.")
url = urlsplit(database_url)
if url.scheme not in {"postgres", "postgresql"} or not url.hostname or not url.path.strip("/"):
    raise ImproperlyConfigured("DATABASE_URL must identify a PostgreSQL database.")
query = parse_qs(url.query)
options = {key: query[key][-1] for key in ("sslmode", "sslrootcert", "options") if key in query}
if not LOCAL and (options.get("sslmode") != "verify-full" or not options.get("sslrootcert")):
    raise ImproperlyConfigured("Deployed databases require verify-full and sslrootcert.")
DATABASES = {"default": {
    "ENGINE": "django.db.backends.postgresql",
    "NAME": unquote(url.path[1:]),
    "USER": unquote(url.username or ""),
    "PASSWORD": unquote(url.password or ""),
    "HOST": url.hostname,
    "PORT": url.port or 5432,
    "OPTIONS": {**options, "connect_timeout": 3},
}}

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https") if not LOCAL else None
SECURE_SSL_REDIRECT = not LOCAL
SESSION_COOKIE_SECURE = not LOCAL
CSRF_COOKIE_SECURE = not LOCAL
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "Asia/Kolkata"
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_RATES": {"apartment_registration": "10/hour", "launch_waitlist": "20/hour", "join_code": "30/hour", "supplier_apply": "10/hour"},
}
