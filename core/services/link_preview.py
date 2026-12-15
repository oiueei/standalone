"""The ``<head>`` a link preview reads, filled in for the pages a stranger may open.

WhatsApp, Telegram, Signal, iMessage and Slack do not run JavaScript: they read the
HTML the server sends. ``spa_index`` serves the same ``index.html`` for every route,
so without this a shared link shows "OIUEEI" and the icon, nothing else.

**The rule: a preview shows only what a visitor with no account could already read
on the page.** A collection or thing is previewed when its own ``can_view(None)``
says so — the model's rule, not a copy of it. Every other page — one that is none of
these routes, and a target that is private, inactive or unknown — gets the site's own
card (``site_preview``; ``og:url`` is the site's root). It is the same bytes whatever
the page, so a private collection cannot be told apart from a code that does not exist.

A collection with no description of its own is described by its kind's sentence
(``kind_what_<KIND>``, the app's own words for it): a card is never only a title.

``c/<name>`` (a collection's web address, the current name or an old one) is
previewed like the collection it names, and ``c/<name>/things/<code>`` like the
thing; the card's address is always the **current** name. A closed collection and a
name that exists nowhere get the very same site card.

``share/<token>`` is previewed with the filter ``SharePreviewView`` uses and, like
that endpoint, **with name and description only — never the photo**: the card must
not give a holder of the link more than the join page does.
"""

import json
import logging
import re

from django.conf import settings
from django.utils.html import escape
from django.utils.module_loading import import_string

from core.models import Collection, Thing
from core.models.collection import KIND_PREFIXES
from core.services.collection_slugs import resolve_slug
from core.services.email_texts import T
from core.utils import asset_url, parse_localized

logger = logging.getLogger(__name__)

# The address of a collection's page: one prefix per kind, and the pre-kind one
# (an unknown code reaches the SPA under it, and previews nothing).
PREVIEW_COLLECTION_PREFIXES = ("collections", *KIND_PREFIXES)

DESCRIPTION_LIMIT = 200
SITE_NAME = "OIUEEI"
# What a deployment's page may say it is written in (``lang``) and, with
# ``x-default``, the keys of its ``alternates``.
PAGE_LANGS = ("es", "ca", "en")
ALTERNATE_KEYS = (*PAGE_LANGS, "x-default")
# What the site's card says the app is, as structured data (``site_json_ld``): the
# licence it is published under and the repository of the product it runs.
LICENSE_URL = "https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12"
PRODUCT_REPOSITORY = "https://github.com/oiueei/standalone"

_SEGMENT = r"([^/]+)"
_THING_ROUTES = (
    re.compile(r"things/" + _SEGMENT),
    re.compile(r"(?:" + "|".join(PREVIEW_COLLECTION_PREFIXES) + r")/[^/]+/things/" + _SEGMENT),
)
_SHARE_ROUTE = re.compile(r"share/" + _SEGMENT)

_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+", re.MULTILINE)
_LIST_MARK = re.compile(r"^\s*(?:[-*+]|\d+\.)\s+", re.MULTILINE)
_EMPHASIS = re.compile(r"\*\*|__|\*|(?<!\w)_|_(?!\w)")
_TABLE_RULE = re.compile(r"^\s*\|?(?:\s*:?-{3,}:?\s*\|?)+\s*$", re.MULTILINE)
_TITLE = re.compile(r"<title>.*?</title>", re.IGNORECASE | re.DOTALL)
_ROOT = '<div id="root"></div>'
_HTML_OPEN = re.compile(r"<html\b[^>]*>", re.IGNORECASE)
_LANG_ATTR = re.compile(r"\slang=(?:\"[^\"]*\"|'[^']*'|[^\s>]*)", re.IGNORECASE)


def _instance_lang():
    """The deployment's own language (``EMAIL_LANGUAGE``), the one ``T`` speaks
    when it is given none."""
    return getattr(settings, "EMAIL_LANGUAGE", "en") or "en"


def _read(value, lang):
    """``(text, language)`` of a possibly-localized value for a reader of ``lang``.

    The text is ``resolve_localized``'s (``lang`` → ``es`` → the first one written);
    the language is the one that text is in, so the page can say it. Plain text is
    in the language the owner set (``lang``), else the deployment's.
    """
    localized = parse_localized(value)
    if localized is None:
        return value, lang or _instance_lang()
    for key in (lang, "es"):
        if key and key in localized:
            return localized[key], key
    key = next(iter(localized))
    return localized[key], key


def plain_description(markdown, limit=DESCRIPTION_LIMIT):
    """One line of plain text out of a Markdown description, cut at a word."""
    text = _LINK.sub(r"\1", markdown or "")
    text = _TABLE_RULE.sub("", text)
    text = _HEADING.sub("", text)
    text = _LIST_MARK.sub("", text)
    text = _EMPHASIS.sub("", text)
    text = text.replace("|", " ")
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    cut = text[:limit]
    if text[limit] != " ":
        cut = cut.rsplit(" ", 1)[0] if " " in cut else cut
    return cut.rstrip(" ,.;:-") + "…"


def _preview(source, lang, with_image):
    title, title_lang = _read(source.headline, lang)
    description, _ = _read(source.description, lang)
    return {
        "title": title,
        "description": plain_description(description),
        "image": asset_url(source.thumbnail) if with_image else None,
        "lang": title_lang,
    }


def _collection_preview(collection, with_image):
    """A collection's card: its own description, or — when it has none in the
    language of the reader — the sentence of its kind, so a card is never only a
    title. The sentence says what the kind is and nothing about this group, which
    the join page already tells anyone holding the link."""
    lang = collection.language or None
    card = _preview(collection, lang, with_image)
    if not card["description"]:
        card["description"] = T(f"kind_what_{collection.kind}", lang)
    return card


def site_json_ld(root):
    """The app described as a schema.org ``WebApplication``, for the site's card:
    its name, the instance's address (``root``), what it is, the instance's language,
    the licence and the product's repository. No price: that is each deployment's."""
    return {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        "name": SITE_NAME,
        "url": root,
        "description": T("generic_parent_pitch"),
        "inLanguage": _instance_lang(),
        "applicationCategory": "LifestyleApplication",
        "operatingSystem": "Web",
        "license": LICENSE_URL,
        "isBasedOn": PRODUCT_REPOSITORY,
    }


def site_preview(root=None):
    """The card of every page that has none of its own: what OIUEEI is, in the
    deployment's language. No database, no photo, and nothing that depends on the
    page, so a private collection and a code that names nothing get the same one.

    Its title is the name and the app's own phrase ("OIUEEI · share what you have
    …", the footer's ``footer.tagline``), and it is the whole title: no
    " — OIUEEI" after it. With ``root`` (the instance's absolute address, the same
    for every page) it carries the app's structured data (``site_json_ld``)."""
    card = {
        "title": f"{SITE_NAME} · {T('site_tagline')}",
        "description": T("generic_parent_pitch"),
        "image": None,
        "lang": _instance_lang(),
        "site": True,
    }
    if root:
        card["json_ld"] = site_json_ld(root)
    return card


def _page_path(path):
    """A path as ``DEPLOYMENT_PAGES`` keys it: with or without its final ``/``."""
    return path.rstrip("/") or "/"


def deployment_pages():
    """``{path: page}`` of the deployment's own pages (``DEPLOYMENT_PAGES``), in the
    deployment's language, paths without a final ``/``; ``{}`` when it names none.

    The function is the deployment's; a failure of it (it raises, or answers with
    something that is not a dict of dicts) is logged as a warning that names the
    setting and answered with ``{}``, so the page gets the site's card and never a
    500.
    """
    path = getattr(settings, "DEPLOYMENT_PAGES", "")
    if not path:
        return {}
    try:
        pages = import_string(path)(_instance_lang())
        if not isinstance(pages, dict) or not all(isinstance(p, dict) for p in pages.values()):
            raise TypeError("it did not answer {path: {...}}")
        return {_page_path(key): page for key, page in pages.items()}
    except Exception as exc:  # noqa: BLE001 — the deployment's code; the page must load
        logger.warning("DEPLOYMENT_PAGES %s failed (%s); serving the site's card", path, exc)
        return {}


def _page_lang(path, page):
    """The language a deployment's page says it is written in (``lang``), else the
    instance's; a value outside ``PAGE_LANGS`` is warned about and ignored."""
    lang = page.get("lang")
    if lang is None:
        return _instance_lang()
    if lang in PAGE_LANGS:
        return lang
    logger.warning(
        "DEPLOYMENT_PAGES %s: %s has lang %r, not one of %s; using the instance's",
        settings.DEPLOYMENT_PAGES,
        path,
        lang,
        ", ".join(PAGE_LANGS),
    )
    return _instance_lang()


def _is_site_path(value):
    """Whether ``value`` is a path on this site: "//host" and "/\\host" are how a
    browser is sent elsewhere."""
    return (
        isinstance(value, str)
        and value.startswith("/")
        and not value.startswith("//")
        and not value.startswith("/\\")
    )


def page_alternates(path, page):
    """``[(hreflang, path)]`` of the other-language versions a deployment's page at
    ``path`` names in ``alternates`` (``{lang or "x-default": path}``), in the order
    it wrote them; ``[]`` when it names none.

    An entry whose key is not in ``ALTERNATE_KEYS`` or whose path is not on this
    site is warned about and dropped. A page is one of its own versions (search
    engines require it), so when no entry points at ``path`` it is added, under its
    own language, or under ``x-default`` when that language already names another
    path.
    """
    alternates = page.get("alternates")
    if alternates is None:
        return []
    path = _page_path(path)
    setting = settings.DEPLOYMENT_PAGES
    if not isinstance(alternates, dict):
        logger.warning("DEPLOYMENT_PAGES %s: %s has alternates that are no dict", setting, path)
        return []
    entries = {}
    for key, target in alternates.items():
        if key in ALTERNATE_KEYS and _is_site_path(target):
            entries[key] = _page_path(target)
        else:
            logger.warning(
                "DEPLOYMENT_PAGES %s: %s has an alternate %r: %r that is no language "
                "and path on this site; dropped",
                setting,
                path,
                key,
                target,
            )
    if entries and path not in entries.values():
        own = _page_lang(path, page)
        free = next((key for key in (own, "x-default") if key not in entries), None)
        if free:
            entries[free] = path
    return list(entries.items())


def page_canonical(path, page):
    """The address a deployment's page at ``path`` names as its canonical
    (``canonical``: another path on this site), or ``None`` when it names none, names
    itself, or names something that is no path on this site (warned about and
    ignored). A page with one is a copy of that address: the sitemap leaves it out."""
    canonical = page.get("canonical")
    if canonical is None:
        return None
    if not _is_site_path(canonical):
        logger.warning(
            "DEPLOYMENT_PAGES %s: %s has a canonical %r that is no path on this site; ignored",
            settings.DEPLOYMENT_PAGES,
            _page_path(path),
            canonical,
        )
        return None
    canonical = _page_path(canonical)
    return None if canonical == _page_path(path) else canonical


def page_image(path, page):
    """The image a deployment's page names for its card (``image``), or ``None``:
    ``{"url", "width", "height", "alt"}``, the last three only when valid (positive
    whole numbers, a non-empty string). ``url`` is an absolute http(s) address or a path
    on this site (made absolute where the page is served); anything else drops the
    whole image, with a warning."""
    image = page.get("image")
    if image is None:
        return None
    url = image.get("url") if isinstance(image, dict) else None
    absolute = isinstance(url, str) and url.startswith(("https://", "http://"))
    if not (absolute or _is_site_path(url)):
        logger.warning(
            "DEPLOYMENT_PAGES %s: %s has an image with no https/http address or site path; ignored",
            settings.DEPLOYMENT_PAGES,
            _page_path(path),
        )
        return None
    card = {"url": url}
    for key in ("width", "height"):
        value = image.get(key)
        if isinstance(value, int) and not isinstance(value, bool) and value > 0:
            card[key] = value
    alt = image.get("alt")
    if isinstance(alt, str) and alt.strip():
        card["alt"] = alt.strip()
    return card


def deployment_preview(path):
    """The card of a deployment's own page at ``path`` (with or without its final
    ``/``), or ``None``. It asks the database nothing.

    Its ``title`` is the whole ``<title>`` (no " — OIUEEI" after it), its
    ``description`` the card's, its ``canonical`` the page's own address, and its
    ``body_html`` goes inside ``#root`` **as it is**: it is the deployment's own HTML,
    not anything a user wrote, and keeping it safe is the deployment's job. Its
    ``json_ld``, when there is one, becomes a ``<script type="application/ld+json">``.
    Its ``lang`` is the page's own when it names one, and ``alternates`` are the
    versions of it in other languages (``page_alternates``).
    """
    page = deployment_pages().get(_page_path(path))
    if page is None:
        return None
    image = page_image(path, page)
    return {
        "title": str(page.get("title") or SITE_NAME),
        "description": str(page.get("description") or ""),
        "image": image["url"] if image else None,
        "image_meta": image,
        "lang": _page_lang(_page_path(path), page),
        "alternates": page_alternates(path, page),
        "whole_title": True,
        "body_html": str(page.get("body_html") or ""),
        "json_ld": page.get("json_ld"),
        "canonical": page_canonical(path, page) or _page_path(path),
        "path": _page_path(path),
    }


_APP_PAGES = {"/legal": "legal", "/contact": "contact"}
_ACCOUNT_ROOTS = frozenset(
    {
        "login",
        "logout",
        "verify",
        "rsvp",
        "magic-link",
        "me",
        "new",
        "my-bookings",
        "owner-bookings",
        "swaps",
        "digest",
    }
)
# The pages under `/{kind}/{code}` and `/c/{name}` that only mean something with a
# session (the SPA's protected routes), and a thing's own three.
_ACCOUNT_GROUP_PAGES = frozenset(
    {
        "edit",
        "settings",
        "google-calendar",
        "stats",
        "delete",
        "invites",
        "leave",
        "add",
        "import",
        "point",
    }
)
_ACCOUNT_THING_PAGES = frozenset({"edit", "request", "delete"})


def is_account_route(path):
    """Whether ``path`` is a page that only means something with a session or is a
    step of signing in — without touching the database. It is the SPA's own list:
    the doors (``/login``, ``/logout``, ``/verify/…`` and its aliases, the digest
    and notification links), ``/me…``, ``/my-bookings``, ``/owner-bookings``,
    ``/swaps/…``, ``/new`` and ``/{kind}/new``, a group's settings, members, import
    and delete pages and a thing's edit, request and delete pages (under a kind's
    address, ``/collections``, ``/c/{name}`` or ``/things``), and any single
    segment that is neither ``/legal`` nor ``/contact`` (a profile, or an address
    nobody has).

    It looks at the shape only, never at whether a group exists, so every code gets
    the same answer."""
    parts = path.strip("/").split("/")
    first = parts[0]
    if first == "":
        return False
    if len(parts) == 1:
        return f"/{first}" not in _APP_PAGES
    if first in _ACCOUNT_ROOTS:
        return True
    if first == "things":
        return len(parts) == 3 and parts[2] in _ACCOUNT_THING_PAGES
    if first not in (*PREVIEW_COLLECTION_PREFIXES, "c"):
        return False
    if len(parts) == 2:
        return parts[1] == "new" and first != "c"
    if parts[2] in _ACCOUNT_GROUP_PAGES or (parts[2] == "organisation" and len(parts) == 3):
        return True
    return len(parts) == 5 and parts[2] == "things" and parts[4] in _ACCOUNT_THING_PAGES


def account_preview():
    """The card of the pages ``is_account_route`` names: the site's own text and
    nothing of the page, with ``noindex`` and no canonical (a search engine must not
    take them for the front door). No database, the same bytes for every one."""
    card = site_preview()
    card["noindex"] = True
    card["path"] = "/"
    return card


def app_page_preview(path):
    """The head of the app's own public pages, ``/legal`` and ``/contact`` (title and
    description in the deployment's language, their own address as canonical), or
    ``None``. The text of ``/legal`` is not here: it lives in the app's bundle, and a
    second copy on the server could drift from it."""
    key = _APP_PAGES.get(_page_path(path))
    if key is None:
        return None
    return {
        "title": T(f"{key}_page_title"),
        "description": T(f"{key}_page_description"),
        "image": None,
        "lang": _instance_lang(),
        "canonical": _page_path(path),
        "path": _page_path(path),
    }


def json_ld_script(data):
    """``data`` as a ``<script type="application/ld+json">`` that cannot end early:
    ``<``, ``>`` and ``&`` are written as JSON escapes, so no ``</script>`` (nor
    ``<!--``) inside a value closes it or opens anything. A data block: the browser
    runs none of it, so the CSP has nothing to block."""
    text = (
        json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    return f'<script type="application/ld+json">{text}</script>'


def route_for_preview(path):
    """What a path would look up for a preview, or ``None`` — **without touching the
    database**: ``("collection", code)``, ``("thing", code)`` or ``("share", token)``.

    A ``None`` is a route that was never going to ask anything, which is what lets a
    caller count only the visits that will.
    """
    route = path.strip("/")
    parts = route.split("/")
    if parts[0] in PREVIEW_COLLECTION_PREFIXES and (
        len(parts) == 2 or (len(parts) == 3 and parts[2] == "join")
    ):
        return "collection", parts[1], "/join" if len(parts) == 3 else ""
    for pattern in _THING_ROUTES:
        match = pattern.fullmatch(route)
        if match:
            return "thing", match.group(1)
    match = _SHARE_ROUTE.fullmatch(route)
    if match:
        return "share", match.group(1)
    if parts[0] == "c" and len(parts) >= 2 and parts[1]:
        rest = parts[2:]
        if not rest or rest == ["join"]:
            return "named_collection", parts[1], "/join" if rest else ""
        if len(rest) == 2 and rest[0] == "things":
            return "named_thing", parts[1], rest[1]
    return None


def preview_for_route(route):
    """``{"title", "description", "image"}`` for a route from ``route_for_preview``
    that a stranger may preview, else ``None``. This is where the queries are.

    A card that is reached by a name carries ``path``, the address it should say it
    has: the collection's current name, whichever name the link used.
    """
    kind, key, *more = route
    if kind in ("named_collection", "named_thing"):
        return _named_preview(kind, key, more[0])
    if kind == "collection":
        collection = Collection.objects.filter(code=key).first()
        if collection is None or not collection.can_view(None):
            return None
        card = _collection_preview(collection, with_image=True)
        return _listing(card, collection, lambda: f"{collection.public_path()}{more[0]}")
    if kind == "thing":
        thing = Thing.objects.filter(code=key).first()
        if thing is None or not thing.can_view(None):
            return None
        home = thing.collections.first()
        card = _preview(thing, (home.language if home else "") or None, with_image=True)
        return _listing(card, home, lambda: f"{home.public_path()}/things/{thing.code}")
    collection = Collection.objects.filter(share_token=key, status=Collection.Status.ACTIVE).first()
    if collection is None:
        return None
    card = _collection_preview(collection, with_image=False)
    # The page's own text names the group and says nothing more: the join page
    # behind the link is where the rest is read.
    card["body_text"] = ""
    # An invitation is never a page for search engines, whatever the group says.
    card["noindex"] = True
    return card


def _listing(card, collection, address):
    """``card`` with what it tells search engines: a page of a group that counts
    as listed (``Collection.is_search_listed``) names its own address as canonical
    (``address()``, built only then: the group's name when it has one); any other
    says ``noindex``."""
    if collection is not None and collection.is_search_listed():
        card["canonical"] = address()
    else:
        card["noindex"] = True
    return card


def _named_preview(kind, slug, extra):
    found = resolve_slug(slug)
    if found is None or not found[0].can_view(None):
        return None
    collection = found[0]
    if kind == "named_collection":
        card = _collection_preview(collection, with_image=True)
        card["path"] = f"{collection.public_path()}{extra}"
        return _listing(card, collection, lambda: card["path"])
    thing = collection.things.filter(code=extra).first()
    if thing is None or not thing.can_view(None):
        return None
    card = _preview(thing, collection.language or None, with_image=True)
    card["path"] = f"{collection.public_path()}/things/{thing.code}"
    return _listing(card, collection, lambda: card["path"])


def inject_preview(html, preview, url, canonical=None, alternates=()):
    """``html`` with the title and the Open Graph tags of ``preview`` filled in, and
    ``<html lang>`` set to the language the card speaks (``preview["lang"]``; the
    browser's ``detect-lang.js`` still corrects it for a person's own language),
    and an empty ``<div id="root"></div>`` filled with the card's text (``_body``).

    What search engines are told: ``<meta name="robots" content="noindex">`` when
    the card says ``noindex``; ``<link rel="canonical">`` to ``canonical`` (an
    absolute address) when one is given, which ``spa_index`` does for the site's
    card (the root) and for a page of a listed group (its own address); one
    ``<link rel="alternate" hreflang>`` for each ``(lang, absolute address)`` of
    ``alternates``.

    Every value is escaped: they are an owner's words inside HTML attributes. An
    ``index.html`` without ``<title>`` or ``</head>`` comes back as it was.
    """
    if not _TITLE.search(html) or "</head>" not in html:
        return html
    title = escape(preview["title"])
    description = escape(preview["description"])
    image = preview["image"]
    tags = []
    if description:
        tags.append(f'<meta name="description" content="{description}">')
        tags.append(f'<meta property="og:description" content="{description}">')
    tags += [
        f'<meta property="og:title" content="{title}">',
        f'<meta property="og:site_name" content="{SITE_NAME}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:url" content="{escape(url)}">',
    ]
    if image:
        tags.append(f'<meta property="og:image" content="{escape(image)}">')
        meta = preview.get("image_meta") or {}
        for key in ("width", "height", "alt"):
            if key in meta:
                tags.append(f'<meta property="og:image:{key}" content="{escape(str(meta[key]))}">')
    if preview.get("noindex"):
        tags.append('<meta name="robots" content="noindex">')
    if canonical:
        tags.append(f'<link rel="canonical" href="{escape(canonical)}">')
    tags += [
        f'<link rel="alternate" hreflang="{escape(lang)}" href="{escape(href)}">'
        for lang, href in alternates
    ]
    if preview.get("json_ld"):
        tags.append(json_ld_script(preview["json_ld"]))
    tags.append(
        f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">'
    )
    whole = preview.get("site") or preview.get("whole_title")
    page_title = title if whole else f"{title} — {SITE_NAME}"
    html = _TITLE.sub(lambda _: f"<title>{page_title}</title>", html, count=1)
    if preview.get("lang"):
        html = _set_lang(html, preview["lang"])
    html = html.replace(_ROOT, f'<div id="root">{_body(preview)}</div>', 1)
    return html.replace("</head>", "".join(tags) + "</head>", 1)


def _body(preview):
    """The text inside ``#root`` for a reader that runs no JavaScript (a search
    engine's or an AI's crawler). React replaces it when it mounts.

    The site's card says what OIUEEI is and links the sign-in and legal pages — the
    same bytes on every page that carries it; any other card, its name and its
    description (a share link's, its name only). Every value is escaped.
    """
    if "body_html" in preview:
        return preview["body_html"]
    if preview.get("site"):
        return (
            f"<main><h1>{SITE_NAME}</h1>"
            f"<p>{escape(T('site_tagline'))}</p>"
            f"<p>{escape(T('generic_parent_pitch'))}</p>"
            f'<p><a href="/login">{escape(T("site_link_login"))}</a> · '
            f'<a href="/legal">{escape(T("site_link_legal"))}</a></p></main>'
        )
    text = preview.get("body_text", preview["description"])
    paragraph = f"<p>{escape(text)}</p>" if text else ""
    return f"<main><h1>{escape(preview['title'])}</h1>{paragraph}</main>"


def _set_lang(html, lang):
    """``html`` with its ``<html>`` tag's ``lang`` replaced by ``lang``."""

    def tag(match):
        bare = _LANG_ATTR.sub("", match.group(0))
        return f'{bare[:5]} lang="{escape(lang)}"{bare[5:]}'

    return _HTML_OPEN.sub(tag, html, count=1)
