"""Deploy-time checks for the settings that only fail once somebody uses them.

The checks here guard the same class of outage rather than a feature: a setting
that nothing reads at startup passes `manage.py check`, passes the Heroku
`release` phase, boots a healthy dyno — and then surfaces as a 500 on a request,
after the deploy has already been declared successful.

## `CREATOR_POLICY`, the setting a deployment points at its own code

`CREATOR_POLICY` names a class by dotted path, and it is resolved **lazily** —
on the first call to `get_creator_policy()`, which is to say on the first
request that creates something or asks `GET /auth/me/`. Nothing reads it at
startup, so before this check `manage.py check` passed, the Heroku `release`
phase (which runs `migrate`) passed, the dyno booted, and a typo surfaced only
as a 500.

That 500 is the expensive part. `/auth/me/` is what the SPA calls on **every**
app load, so a one-character mistake in a config var does not degrade a corner
of the product — it takes the whole frontend down for everyone, after the deploy
has already been declared successful. This check turns that into a failed
deploy, where it costs nobody anything.

It deliberately does the same work the runtime does — import the path *and*
instantiate it — because a check that merely inspected the string would pass on
a path whose module raises at import time, or whose `__init__` needs arguments.

**`DEPLOYMENT_URLCONFS` deliberately has no twin here.** It is resolved when the
URLconf is built, and Django's own `check_url_config` is registered as the
checks framework is imported — before any app's `ready()` — so it always runs
first and already fails the deploy on an unimportable module or one with no
`urlpatterns`. A second check could never win that race; it would only rot.

## `OBJECT_STORAGE_*`, the five that have to be set together

Storage is **optional**: unset, the app runs and serves everything it already
has, which is what keeps a checkout usable without an account. That is a
supported state and the check below leaves it alone.

What it catches is the state in between. Set four of the five and the deployment
looks entirely healthy — `MEDIA_PUBLIC_BASE_URL` still derives from the endpoint
and bucket, so existing images render and the CSP is right — while
`storage._config()` raises `ImproperlyConfigured` on the first upload anybody
attempts. Nothing before that moment says a word. All-or-none is the real
contract, so it is worth stating at deploy time rather than discovering from a
user who could not add a photo.

## `ANON_API_RATE`, the ceiling every anonymous API request is counted against

`core.throttles.AnonymousApiThrottle` reads the setting on **every** anonymous
request, so a value it cannot parse does not degrade a corner: it answers 500 to
each visitor with no session — the whole public side of the product — and only
after the deploy has been declared successful. The check asks the throttle's own
reader, `core.throttles.parse_rate`, so the two cannot disagree about what a rate
is. That reader is strict on purpose (a lenient one read `"300/M"`, a capital, as
300 a **second**): a count of at least 1, a slash, an optional multiplier and an
explicit period `s`/`m`/`h`/`d`. The off switch is `"0"` (or empty) on its own,
never `"0/m"`.
"""

from django.conf import settings
from django.core.checks import Error, Warning, register
from django.utils.module_loading import import_string

from core.throttles import parse_rate

# The five that make up one credential set (`core/services/storage.py::_config`).
_STORAGE_SETTINGS = (
    "OBJECT_STORAGE_ENDPOINT",
    "OBJECT_STORAGE_BUCKET",
    "OBJECT_STORAGE_REGION",
    "OBJECT_STORAGE_ACCESS_KEY",
    "OBJECT_STORAGE_SECRET_KEY",
)


@register()
def check_creator_policy(app_configs, **kwargs):
    """`CREATOR_POLICY` names a real, importable, instantiable `CreatorPolicy`."""
    from core.services.creator_policy import CreatorPolicy

    path = getattr(settings, "CREATOR_POLICY", "")
    if not path:
        return [
            Error(
                "CREATOR_POLICY is empty.",
                hint=(
                    "Unset it to take the default "
                    "(core.services.creator_policy.OpenCreatorPolicy), which is "
                    "OIUEEI as a product: anyone with an account may create anything."
                ),
                id="core.E001",
            )
        ]

    try:
        policy_class = import_string(path)
    except ImportError as exc:
        return [
            Error(
                f"CREATOR_POLICY points at {path!r}, which cannot be imported: {exc}",
                hint=(
                    "Every collection and thing created on this deployment asks this "
                    "class, and GET /auth/me/ serves what it answers — so an "
                    "unimportable path 500s the endpoint the SPA calls on every load."
                ),
                id="core.E002",
            )
        ]

    if not (isinstance(policy_class, type) and issubclass(policy_class, CreatorPolicy)):
        return [
            Error(
                f"CREATOR_POLICY points at {path!r}, which is not a CreatorPolicy subclass.",
                hint=(
                    "Subclass core.services.creator_policy.CreatorPolicy and "
                    "override capabilities()."
                ),
                id="core.E003",
            )
        ]

    try:
        # Instantiated the way `get_creator_policy()` does. A subclass whose
        # __init__ needs arguments would import cleanly and then fail on the
        # first request, which is the failure mode this whole module exists for.
        policy_class()
    except Exception as exc:  # noqa: BLE001 — any failure here is a broken deployment
        return [
            Error(
                f"CREATOR_POLICY {path!r} could not be instantiated: {exc!r}",
                hint=(
                    "It is constructed once with no arguments and shared across "
                    "requests, so it must take none and must be stateless."
                ),
                id="core.E004",
            )
        ]

    return []


@register()
def check_object_storage(app_configs, **kwargs):
    """The five `OBJECT_STORAGE_*` settings are either all set, or all unset.

    A `Warning`, not an `Error`: unlike `CREATOR_POLICY` — which every deployment
    has, and whose default is a real value — storage is genuinely optional, and
    an `Error` would refuse to start the very checkout this setting is optional
    for. A half-configured one is still always a mistake, so it must be said out
    loud; `manage.py check --fail-level WARNING` is there for a deployment that
    wants it fatal.
    """
    missing = [name for name in _STORAGE_SETTINGS if not getattr(settings, name, "")]
    if not missing or len(missing) == len(_STORAGE_SETTINGS):
        return []
    return [
        Warning(
            "Object storage is half-configured: " + ", ".join(missing) + " unset.",
            hint=(
                "The five OBJECT_STORAGE_* settings are one credential set. With some "
                "of them the app boots, serves every image it already has and reports "
                "nothing wrong — and then answers 500 on the first upload anybody "
                "tries. Set all five, or none (uploads are simply off)."
            ),
            id="core.W001",
        )
    ]


@register()
def check_anon_api_rate(app_configs, **kwargs):
    """`ANON_API_RATE` is `"0"`/empty (off) or a rate like `"300/m"` the throttle can read."""
    rate = str(getattr(settings, "ANON_API_RATE", "") or "").strip()
    try:
        parse_rate(rate)
        return []
    except ValueError:
        pass
    return [
        Error(
            f"ANON_API_RATE is {rate!r}, which is not a rate.",
            hint=(
                'Use a count, a slash and a period — "300/m", "20/s", "1000/5m", '
                '"5/h", "10000/d" — or "0" to switch the ceiling off. Every request '
                "with no session is counted against it, so a value the throttle "
                "cannot read answers 500 to all of them."
            ),
            id="core.E005",
        )
    ]


@register()
def check_viral_line_provider(app_configs, **kwargs):
    """`VIRAL_LINE_PROVIDER`, when set, names an importable, callable function.

    Empty is the standalone default and has nothing to check. A bad path would not
    stop an email (a provider that fails only costs it its growth line), so without
    this check a typo would quietly switch the line off for every recipient.
    """
    from django.utils.module_loading import import_string

    path = getattr(settings, "VIRAL_LINE_PROVIDER", "")
    if not path:
        return []
    try:
        provider = import_string(path)
    except ImportError as exc:
        reason = f"which cannot be imported: {exc}"
    else:
        if callable(provider):
            return []
        reason = "which is not callable"
    return [
        Error(
            f"VIRAL_LINE_PROVIDER points at {path!r}, {reason}",
            hint=(
                "Point it at a function `provider(user, lang)` returning "
                '`{"text": ..., "cta": ..., "path": "/..."}` or `None`, or leave it empty '
                "for core's own growth lines."
            ),
            id="core.E006",
        )
    ]


@register()
def check_deployment_pages(app_configs, **kwargs):
    """`DEPLOYMENT_PAGES`, when set, names an importable, callable function.

    Empty is the standalone default and has nothing to check. A bad path would not
    break a page (the site's card is served instead, with a warning), so without this
    check a typo would quietly leave a deployment's pages without their own text.
    """
    path = getattr(settings, "DEPLOYMENT_PAGES", "")
    if not path:
        return []
    try:
        pages = import_string(path)
    except ImportError as exc:
        reason = f"which cannot be imported: {exc}"
    else:
        if callable(pages):
            return []
        reason = "which is not callable"
    return [
        Error(
            f"DEPLOYMENT_PAGES points at {path!r}, {reason}",
            hint=(
                "Point it at a function `pages(lang)` returning "
                '`{"/path": {"title": ..., "description": ..., "body_html": ..., '
                '"json_ld": ...}}`, or leave it empty for no pages of your own.'
            ),
            id="core.E007",
        )
    ]
