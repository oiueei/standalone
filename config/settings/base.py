"""
Base settings for OIUEEI project.
"""

import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent.parent

# SECURITY WARNING: keep the secret key used in production secret!
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY")
if not SECRET_KEY:
    raise ValueError("DJANGO_SECRET_KEY environment variable must be set")

# SECURITY WARNING: don't run with debug turned on in production!
# Default False (fail-closed): a missing/typo'd DJANGO_DEBUG must NOT leak
# stack traces or drop the cookie Secure flag. development.py opts back in.
DEBUG = os.environ.get("DJANGO_DEBUG", "False").lower() == "true"

ALLOWED_HOSTS = os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")


# Application definition

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third party
    "rest_framework",
    "corsheaders",
    "rest_framework_simplejwt.token_blacklist",
    "django_otp",
    "django_otp.plugins.otp_totp",
    "django_otp.plugins.otp_static",
    # Local
    "core",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    # Apply CSP/Permissions-Policy in every environment, not just production.
    # Production additionally inserts WhiteNoise right after this so the SPA shell
    # it serves still gets these headers.
    "core.middleware.SecurityHeadersMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    # Resolves request.user's OTP verification state — required by OTPAdminSite
    # (config/urls.py) to gate admin login behind a second factor.
    "django_otp.middleware.OTPMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    # Innermost (after the view): records the DRF-authenticated user's daily
    # activity — request.user is only resolved once a DRF view touches it.
    "core.middleware.DailyActivityMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"


# Password validation (for admin users - regular users use magic link)
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]


# Internationalization
LANGUAGE_CODE = "en-us"
# The deployment's wall clock: what "today" and "now" mean for every date-based
# rule (a reservation's horizon, tomorrow's reminders, the day an event counts
# towards) and the zone a HOUR-unit collection's `opening_hours` are written in
# — "10:00" there is 10:00 where the space is. Set it to where your groups are
# (an IANA name, e.g. `Europe/Madrid`); UTC is only the neutral default, and it
# makes "a slot that already began today" undecidable for a venue anywhere
# else. Django validates the name at startup, so a typo fails the boot rather
# than silently shifting every day boundary.
TIME_ZONE = os.environ.get("DJANGO_TIME_ZONE", "UTC")
USE_I18N = True
USE_TZ = True


# Static files (CSS, JavaScript, Images)
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"


# Default primary key field type
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Opt into Django 6.0's behaviour now: a scheme-less URL typed into a form
# URLField (the admin's auto-generated Collection form has one for `home_page`)
# is completed to https://, not http://.
FORMS_URLFIELD_ASSUME_HTTPS = True


# Cache
# A shared backend so rate-limit counters are consistent across gunicorn
# workers and dynos — the default per-process LocMemCache is NOT shared, so
# counters would multiply per worker and reset on every dyno cycle.
# DatabaseCache reuses the existing PostgreSQL add-on at zero extra cost;
# the cache table is created by migration (see core/migrations).
# Note: DatabaseCache increments are not atomic, so under heavy concurrency
# a rate-limit counter can slightly under-count (a few requests over the limit).
# Accepted: the limits are coarse abuse-prevention, not exact quotas.
#
# MAX_ENTRIES is set on purpose. Django's default is 300, and past it every write
# culls: the expired rows go, and then a third of the live ones, lowest key
# first. This table holds the operator's daily quotas (`invq:` invitations,
# `joinq:` joins, ~24h) beside the short-lived limiter windows (`rl:`), and the
# quotas sort first — so 300 live keys from anything (a few hundred client IPs
# hitting any IP-limited endpoint within a minute, or 300 members active in a
# day, one `da:` key each) wiped the allowances meant to protect the sending
# domain. Measured on 2026-09-29: 420 IPs, one request each, erased both. At
# 20,000 it takes that many live keys; the cost is the `COUNT(*)` DatabaseCache
# runs on every write, over a table that may grow to that size before its
# expired rows are culled.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "oiueei_cache",
        "OPTIONS": {"MAX_ENTRIES": 20_000},
    }
}


# REST Framework settings
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "core.authentication.CookieJWTAuthentication",
        "rest_framework_simplejwt.authentication.JWTAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
        "rest_framework.renderers.BrowsableAPIRenderer",
    ],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
    ],
    "EXCEPTION_HANDLER": "core.exceptions.api_exception_handler",
    "DEFAULT_PAGINATION_CLASS": "core.pagination.StandardResultsPagination",
    "PAGE_SIZE": 20,
    # One ceiling per IP for whatever a visitor with no session reads; see
    # `ANON_API_RATE` below and `core/throttles.py`.
    "DEFAULT_THROTTLE_CLASSES": ["core.throttles.AnonymousApiThrottle"],
}


# JWT signing key — defaults to SECRET_KEY but can be set independently via the
# JWT_SIGNING_KEY env var, so the two can be rotated separately. Rotating
# SECRET_KEY alone would otherwise also invalidate every issued JWT.
JWT_SIGNING_KEY = os.environ.get("JWT_SIGNING_KEY", SECRET_KEY)

# Simple JWT settings
SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=1),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "ALGORITHM": "HS256",
    "SIGNING_KEY": JWT_SIGNING_KEY,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "code",
    "USER_ID_CLAIM": "user_code",
}


# CORS settings
CORS_ALLOWED_ORIGINS = os.environ.get(
    "CORS_ALLOWED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000",
).split(",")

CORS_ALLOW_CREDENTIALS = True

# Response headers the browser is allowed to read from JS on a cross-origin
# request. Same-origin (how this is served by default) ignores this list, but a
# frontend on another domain — a documented deployment shape — cannot see a
# custom header without it. `X-Calendar-Events` / `X-Calendar-Cancelled` are
# load-bearing: the SPA downloads the calendar only when one of them is above
# 0, so a client that reads a missing count as 0 skips a file the server built.
# `Content-Disposition` lets the two JSON exports name their file from the
# server rather than guessing.
CORS_EXPOSE_HEADERS = ["Content-Disposition", "X-Calendar-Events", "X-Calendar-Cancelled"]


# CSRF settings
CSRF_COOKIE_HTTPONLY = False  # React needs to read the cookie
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS = os.environ.get(
    "CSRF_TRUSTED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000",
).split(",")


# Rate limiting (django-ratelimit)
# Bucket limiters per REAL client IP. The built-in "ip" key reads
# REMOTE_ADDR, which behind the Heroku router is a single shared proxy
# address — collapsing every client into one bucket (so "5/m per IP" becomes
# "5/m for everyone", letting one abuser lock out all users). Point it at our
# anti-spoofing helper, which takes the rightmost X-Forwarded-For value
# appended by the Heroku router. Accepts a dotted path called as fn(request).
RATELIMIT_IP_META_KEY = "core.utils.get_client_ip"

# How many proxies in front of this app are trusted to have appended to
# X-Forwarded-For. It decides which entry `core.utils.get_client_ip` reads —
# counted from the right, since only the tail was written by a proxy we control.
#
# The default of 1 is the Heroku router, which appends the connecting client's
# address: the last entry is genuine and anything the client prepended is
# ignored. **A deployment that terminates connections directly must set 0** —
# there, the whole header is client-supplied, and reading it lets one caller mint
# a fresh rate-limit bucket per request, defeating every IP limit in the app.
# Raise it above 1 only when another trusted proxy (a CDN) sits in front.
TRUSTED_PROXY_COUNT = int(os.environ.get("TRUSTED_PROXY_COUNT", "1"))

# API requests one IP may make per window while **not signed in** — `"300/m"`
# is 300 a minute; a count, a slash, an optional multiplier and s/m/h/d
# (`"20/s"`, `"1000/5m"`). A PUBLIC collection is readable by anyone, and without
# a ceiling a script can scrape its things, calendars, FAQ and journeys as fast as
# the dynos answer. The ceiling is per real client IP (`core.utils.get_client_ip`,
# so `TRUSTED_PROXY_COUNT` applies). A page is a handful of reads and a person
# does not open five a second, so 300 a minute is there for scripts, not for
# visitors — but a whole office or school behind one address shares it.
#
# It counts **only** requests with no session: a signed-in member is never
# throttled by it. `"0"` (or empty) switches it off, as does `RATELIMIT_ENABLE`
# (development and the tests). **The count is kept in each web process's memory,
# not in `CACHES`**: it costs the database nothing, and it is approximate on
# purpose — every gunicorn process counts on its own, so one address gets up to
# this rate × processes × dynos, and a restart forgets it. Counted in the shared
# DatabaseCache it quadrupled the queries of every anonymous read and crowded the
# daily quotas out of that table (2026-09-29). A mistyped rate fails the deploy —
# `core.checks.check_anon_api_rate` — rather than 500ing every anonymous
# request. See `core/throttles.py`.
ANON_API_RATE = os.environ.get("ANON_API_RATE", "300/m")

# Invitation emails one account may send per day. This is **operator policy,
# not a product rule**: it protects the deployment's own sending domain and
# reputation, and only the operator knows what their provider tolerates. The
# standalone default is therefore **unlimited** — a self-hoster decides for
# their own instance — while a deployment sets the config var explicitly.
#
# 0 (or unset) means no limit. Also gated by RATELIMIT_ENABLE, which switches
# the whole rate-limiting layer off in development and tests.
INVITE_EMAILS_PER_DAY = int(os.environ.get("INVITE_EMAILS_PER_DAY", "0"))

# How many people one collection may be joined by per day through
# `POST /auth/join/`. The invitation cap above guards the doors an *account*
# sends through; this guards the one that needs no account, where the address
# mailed is whatever a stranger typed and the collection code is public by
# construction. Without it the per-IP limit is all that stands between the
# operator's sending domain and a hundred IPs mailing a hundred strangers each.
#
# Keyed per collection so abusing one group's public code costs that group its
# day and leaves every other collection working — a deployment-wide counter
# would hand the attacker a way to shut joining off for everyone.
#
# 0 (or unset) means no limit, and that is the standalone default: a share link
# pasted into a group chat can legitimately bring in two hundred people in an
# evening. Also gated by RATELIMIT_ENABLE. See `core/services/join_quota.py`.
COLLECTION_JOINS_PER_DAY = int(os.environ.get("COLLECTION_JOINS_PER_DAY", "0"))

# One email to the superusers, once per collection and day, when the joins that
# `POST /auth/join/` and the two signed-in doors counted for a collection reach
# this number. Changes nothing and the owner is never told: it lets the cap above
# be set high, or not at all, and still have somebody notice a collection that
# suddenly grows. 0 (or unset) is off, the default. Counts independently of the
# cap and is gated by RATELIMIT_ENABLE too. See `core/services/join_quota.py`.
COLLECTION_JOINS_ALARM = int(os.environ.get("COLLECTION_JOINS_ALARM", "0"))

# Per-collection capacity guards against mass upload. Same reasoning as the
# invitation cap above: this is the operator protecting their own storage bill
# and moderation load, so the standalone default is **off** and each deployment
# sets its own numbers.
#
# COLLECTION_THINGS_ALARM — cross it and the operator gets ONE email per
#   collection. The owner is never told: a silent tripwire, not a warning, so a
#   real bulk import is not interrupted and someone abusing the endpoint is not
#   told where the line sits.
# COLLECTION_THINGS_BLOCK — adds that would cross it are refused (400) until a
#   superuser ticks `capacity_unblocked` on the collection in the admin.
#
# 0 (or unset) disables each independently. Unlike the invitation cap these do
# NOT follow RATELIMIT_ENABLE: they are a storage ceiling rather than a rate,
# and a test that sets them means to exercise them.
COLLECTION_THINGS_ALARM = int(os.environ.get("COLLECTION_THINGS_ALARM", "0"))
COLLECTION_THINGS_BLOCK = int(os.environ.get("COLLECTION_THINGS_BLOCK", "0"))
COLLECTION_INVITES_ALARM = int(os.environ.get("COLLECTION_INVITES_ALARM", "0"))
COLLECTION_INVITES_BLOCK = int(os.environ.get("COLLECTION_INVITES_BLOCK", "0"))

# Extra URL modules this deployment mounts alongside the product's own routes.
# The standalone ships **none**: everything OIUEEI does as a product already
# lives in `core.urls`.
#
# It exists so a deployment can add views of its own — an operator's service
# layer, a self-hoster's intranet page — **without editing `config/urls.py`**.
# That file is the one both would otherwise have to patch, and re-patch, on
# every update; naming a module here instead is what lets those routes survive
# an upgrade untouched.
#
# Comma-separated dotted paths, e.g. "deployment.urls,intranet.urls". Each is
# mounted at the root and, deliberately, **before** the SPA catch-all — see
# `config/urls.py`, where that ordering is the whole point.
DEPLOYMENT_URLCONFS = [
    module.strip()
    for module in os.environ.get("DEPLOYMENT_URLCONFS", "").split(",")
    if module.strip()
]

# Who may create which kind of collection, and offer a thing under which verb.
# The default says **yes to everyone, always**, which is OIUEEI as a product:
# an account is the only requirement to open a collection or offer a thing.
#
# A deployment with a narrower answer — a cooperative where only the board opens
# COMMUNITY collections, an operator who vets whoever asks to lend — points this
# at its own subclass instead of editing the serializers. Both the enforcement
# and the capabilities the SPA reads from `GET /auth/me/` come from it, so the
# UI can never offer what the API would refuse. See `core/services/creator_policy.py`.
CREATOR_POLICY = os.environ.get("CREATOR_POLICY", "core.services.creator_policy.OpenCreatorPolicy")

# Who gets which growth line in the footer of an email. Empty (the default) keeps
# the catalogue in `core/services/email_texts/`: one random line for everybody. A
# deployment whose recipients can do different things — one may open a kind of
# collection and another has to ask first — points this at its own function,
# `provider(user, lang) -> {"text", "cta", "path"} | None`, which picks the line
# for that one recipient. See SELF_HOSTING.md.
VIRAL_LINE_PROVIDER = os.environ.get("VIRAL_LINE_PROVIDER", "")

# The `<head>` and text of a deployment's own pages, for whoever reads the HTML the
# server sends (a search engine, an AI crawler, a chat app's preview). Empty (the
# default) has none. A deployment with pages of its own in the SPA (`/welcome`, say)
# points this at a function `pages(lang) -> {path: {"title", "description",
# "body_html", "json_ld"}}`; `spa_index` serves those for each exact path and the
# sitemap lists them. See SELF_HOSTING.md and `core.services.link_preview`.
DEPLOYMENT_PAGES = os.environ.get("DEPLOYMENT_PAGES", "")


# Retention periods (GDPR art. 5.1.e), in months unless the name says otherwise.
#
# Nothing here happens on its own: `python manage.py purge_expired_data` is what
# enforces them, and it has to be scheduled (see README §Scheduled jobs). The
# defaults are the ones one deployment decided in its retention table, and they
# are shipped ON because a period that protects the people in the database is a
# better default than "forever" — but they are still **operator policy**, and a
# deployment under a different regime overrides any of them. **0 means keep
# indefinitely**, the same "0 = off" idiom as the quota settings above.
#
# `Event` is anonymised rather than deleted: what expires is the link to a
# person (`actor_code`), not the fact, so the history survives as aggregate.
RETENTION_INACTIVE_ACCOUNT_MONTHS = int(os.environ.get("RETENTION_INACTIVE_ACCOUNT_MONTHS", "24"))
RETENTION_INACTIVE_WARNING_DAYS = int(os.environ.get("RETENTION_INACTIVE_WARNING_DAYS", "30"))
RETENTION_UNVISITED_GUEST_DAYS = int(os.environ.get("RETENTION_UNVISITED_GUEST_DAYS", "60"))
RETENTION_EVENT_ANONYMISE_MONTHS = int(os.environ.get("RETENTION_EVENT_ANONYMISE_MONTHS", "14"))
RETENTION_DAILY_ACTIVITY_MONTHS = int(os.environ.get("RETENTION_DAILY_ACTIVITY_MONTHS", "26"))
RETENTION_NOTIFICATION_MONTHS = int(os.environ.get("RETENTION_NOTIFICATION_MONTHS", "12"))
RETENTION_REPORT_MONTHS = int(os.environ.get("RETENTION_REPORT_MONTHS", "12"))

# Domain of the five demo characters `seed_demo` creates (lala@…, lele@…, …).
# `.test` is reserved (RFC 2606): it cannot exist, so a notice addressed to a
# demo character reaches nobody. A deployment that wants those mails in a real
# inbox sets a domain it controls.
SEED_EMAIL_DOMAIN = os.environ.get("SEED_EMAIL_DOMAIN", "your-domain.test")


# Custom User Model
AUTH_USER_MODEL = "core.User"


# Magic Link settings
MAGIC_LINK_EXPIRY_HOURS = 24
# Send magic-link emails off the request thread (constant-time response, so the
# request-link timing can't reveal whether an email is registered).
# Off by default so dev/test send synchronously and stay deterministic;
# production.py turns it on.
EMAIL_SEND_ASYNC = False
# The single language all outbound email speaks (core/services/email_texts/):
# the public standalone repo defaults to English; a deployment sets e.g.
# EMAIL_LANGUAGE=es. Unknown codes fall back to English per key.
EMAIL_LANGUAGE = os.environ.get("EMAIL_LANGUAGE", "en")
MAGIC_LINK_BASE_URL = os.environ.get(
    "MAGIC_LINK_BASE_URL",
    "http://localhost:3000/verify",
)
# Google Calendar (a curator connects their own calendar to a collection). Off unless both
# are set: with either missing the menu entry, the endpoints and the sync command do not
# exist (core.services.google_calendar_service.google_calendar_enabled).
GOOGLE_CALENDAR_CLIENT_ID = os.environ.get("GOOGLE_CALENDAR_CLIENT_ID", "")
GOOGLE_CALENDAR_CLIENT_SECRET = os.environ.get("GOOGLE_CALENDAR_CLIENT_SECRET", "")
# Where Google sends the curator back. Never built from the request: the Vite proxy
# rewrites the origin (Django sees localhost:8000) and Google compares the URI character
# for character with the one registered for the client.
GOOGLE_CALENDAR_REDIRECT_URI = os.environ.get(
    "GOOGLE_CALENDAR_REDIRECT_URI",
    "http://localhost:3000/api/v1/google-calendar/callback/",
)
RSVP_BASE_URL = os.environ.get(
    "RSVP_BASE_URL",
    "http://localhost:3000/rsvp",
)
SHARE_LINK_BASE_URL = os.environ.get(
    "SHARE_LINK_BASE_URL",
    "http://localhost:3000/share",
)


# Object storage (S3-compatible). It replaced Cloudinary, which served the images
# from the United States — see `core/services/storage.py`, the only module that
# talks to it.
#
# Unset, the app starts and serves fine; uploads and asset deletion are what
# fail. That is what keeps a checkout runnable without an account.
OBJECT_STORAGE_ENDPOINT = os.environ.get("OBJECT_STORAGE_ENDPOINT", "")
OBJECT_STORAGE_BUCKET = os.environ.get("OBJECT_STORAGE_BUCKET", "")
OBJECT_STORAGE_REGION = os.environ.get("OBJECT_STORAGE_REGION", "")
OBJECT_STORAGE_ACCESS_KEY = os.environ.get("OBJECT_STORAGE_ACCESS_KEY", "")
OBJECT_STORAGE_SECRET_KEY = os.environ.get("OBJECT_STORAGE_SECRET_KEY", "")

# The bucket's own virtual-host URL — **where an upload goes**. A presigned URL
# is signed for this host and no other, so this is the origin the browser has to
# be allowed to PUT to, whatever reads are pointed at.
_endpoint_host = OBJECT_STORAGE_ENDPOINT.split("://", 1)[-1].strip("/")
OBJECT_STORAGE_PUBLIC_URL = (
    f"https://{OBJECT_STORAGE_BUCKET}.{_endpoint_host}"
    if OBJECT_STORAGE_BUCKET and _endpoint_host
    else ""
)

# Where assets are **read** from. Defaults to the bucket itself, and is
# deliberately **overridable**: pointing it at a CDN or a custom domain is then a
# config var, not a patch.
#
# The two are separate settings because they are separate hosts the moment
# anybody uses that override, and the CSP needs both — reads from here, writes
# from the bucket above. Deriving one from the other is what made
# `MEDIA_PUBLIC_BASE_URL=https://cdn.example.com` silently forbid every upload.
MEDIA_PUBLIC_BASE_URL = os.environ.get("MEDIA_PUBLIC_BASE_URL", "") or OBJECT_STORAGE_PUBLIC_URL


# Security Headers
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
# X-XSS-Protection (SECURE_BROWSER_XSS_FILTER) intentionally omitted: the header
# is deprecated and the strong CSP (script-src 'self') already supersedes it.

# django-otp: label shown alongside the account name in authenticator apps.
OTP_TOTP_ISSUER = "OIUEEI"
