"""
Custom validators and fields for OIUEEI.

Provides secure validation for user inputs including:
- Image IDs (alphanumeric only)
- Headlines (no HTML/XSS)
- Owner content that may carry one text per language (the ``Localized*`` fields)
"""

import re
from datetime import datetime

from rest_framework import serializers

from core.models.collection import KIND_PREFIXES
from core.utils import parse_localized


def validate_image_id(value):
    """
    Validate that a storage key contains only safe characters.

    Allows letters, numbers, underscores, hyphens, and forward slashes
    (needed for folder-prefixed keys such as oiueei/things/abc123).
    Rejects double slashes, leading/trailing slashes, and any other characters
    to prevent path traversal and injection attacks.

    The rule outlived the provider it was written for: what it guards is a key
    the client hands back after an upload, and a key that can climb out of its
    folder is the same problem whoever stores it.
    """
    if value:
        if not re.match(r"^[a-zA-Z0-9_/.-]+$", value):
            raise serializers.ValidationError(
                "Image ID can only contain letters, numbers, underscores, "
                "hyphens, dots, and forward slashes."
            )
        if "//" in value or value.startswith("/") or value.endswith("/"):
            raise serializers.ValidationError("Image ID contains invalid slash usage.")
        if ".." in value:
            raise serializers.ValidationError("Image ID contains path traversal sequence.")
    return value


def validate_key_folder(value, folder):
    """Keep a stored key inside the folder its field is for.

    ``validate_image_id`` above proves a key is *well-formed*; it says nothing
    about **which** object the key names. The upload ticket already refuses to
    sign a write outside a known folder (``core/views/upload.py``), but the value
    that ends up on the model is whatever the client sends back afterwards — the
    two are separate requests, and nothing tied them together.

    So an authenticated member could put any key they knew into any field of
    their own: a collection's welcome PDF (``oiueei/documents/…``) as their
    profile photo, republishing a document its owner shared with one group. Keys
    carry 128 bits of entropy, so this is defence in depth rather than a hole
    somebody could walk through — but the guard costs one comparison, and "they
    would have to guess it" is a poor thing to be relying on when the field
    already knows what it is for.

    **It refuses only a key that names one of the *other* asset folders**, not
    everything outside its own — a deliberately narrow rule, because the guard
    arrived years after the keys did. Anything else still passes exactly as
    before: a bare Cloudinary-era public id with no folder at all, a key under
    ``storage.SEED_PREFIX`` (the demo's shared fixture pool legitimately backs
    things, collections and profiles alike), whatever shape a future provider
    hands back. Refusing those would have made a field a person could no longer
    save without re-uploading a photo that was working perfectly — a regression
    paid for by every owner of an old row, to close nothing that
    ``ASSET_FOLDERS`` doesn't already cover.

    The folder set is read from ``storage`` rather than written out here for the
    reason it lives there: this and the upload ticket must agree about what the
    folders are, and two copies of that list are one edit away from not.

    ``folder=None`` disables the check, which is what a field with no single
    home wants.
    """
    if not value or not folder:
        return value
    from core.services import storage

    if value.startswith(f"{folder}/"):
        return value
    for other in storage.ASSET_FOLDERS:
        if other != folder and value.startswith(f"{other}/"):
            raise serializers.ValidationError(f"This file must be stored under {folder}/.")
    return value


class ImageIdField(serializers.CharField):
    """
    A CharField that validates storage keys.

    Accepts folder-prefixed keys (e.g. oiueei/things/abc123) as well as
    plain ones. Prevents path traversal and injection attacks.

    ``folder`` binds the key to the one this field is for — see
    :func:`validate_key_folder` for why the ticket alone doesn't. Omit it where a
    field has no single home; every field in this project has one.
    """

    def __init__(self, folder=None, **kwargs):
        self.folder = folder
        kwargs.setdefault("max_length", 255)
        kwargs.setdefault("required", False)
        kwargs.setdefault("allow_blank", True)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return validate_key_folder(validate_image_id(value), self.folder)


def _reject_html_and_unsafe_schemes(value):
    """
    Shared write-path guard for user-supplied text (defence-in-depth).

    Output XSS is already handled by React's escaping, the frontend Markdown
    URL sanitiser, and email autoescaping; these checks simply stop obvious
    markup from reaching storage in the first place. No HTML-sanitisation
    library is used — plain rejection keeps the dependency surface minimal.

    Rejects:
    - HTML tags (``<...>``), which also covers autolinks like ``<javascript:...>``.
    - Dangerous URL schemes in Markdown links, e.g. ``[x](javascript:...)``.
    """
    if re.search(r"<[^>]+>", value):
        raise serializers.ValidationError("HTML tags are not allowed.")
    if re.search(r"]\(\s*(?:javascript|data|vbscript):", value, re.IGNORECASE):
        raise serializers.ValidationError("Unsafe link scheme is not allowed.")


def validate_headline(value):
    """
    Validate a single-line headline.

    Rejects HTML, unsafe link schemes, and line breaks. Line breaks matter
    because headlines flow into email Subject lines, where a raw CR/LF would
    raise Django's ``BadHeaderError`` (header-injection guard) — see
    ``core.services.email_service._send``.
    """
    if value:
        _reject_html_and_unsafe_schemes(value)
        if "\r" in value or "\n" in value:
            raise serializers.ValidationError("Line breaks are not allowed.")
    return value


def validate_text(value):
    """
    Validate a multi-line text field (Markdown allowed).

    Same HTML / unsafe-scheme guards as ``validate_headline``, but permits line
    breaks so Markdown paragraphs and lists survive (e.g. the User ``about`` bio).
    """
    if value:
        _reject_html_and_unsafe_schemes(value)
    return value


class SafeHeadlineField(serializers.CharField):
    """A single-line CharField that rejects HTML, unsafe link schemes and line breaks."""

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return validate_headline(value)


class SafeTextField(serializers.CharField):
    """
    A multi-line CharField (Markdown) that rejects HTML and unsafe link schemes.

    Line breaks are permitted. Used for longer text such as the User ``about`` bio.
    """

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return validate_text(value)


# How much room the *column* gives an owner-localized value: the same text in
# every language OIUEEI speaks (3 × the visible limit) plus the JSON scaffolding.
# The visible limit — what one language may say — stays what it always was and is
# what the field is constructed with. Tags live in a JSONField, so their storage
# cap is ours to pick rather than a column width.
LOCALIZED_HEADLINE_STORAGE = 256
LOCALIZED_TEXT_STORAGE = 1024
LOCALIZED_TAG_STORAGE = 160
# `description` is long-form (2000 visible per language) and lives in a
# TextField, so this is a serializer sanity bound, not a column width: three
# languages of 2000 plus the JSON scaffolding. `deposit_policy` keeps the
# 256/1024 shape above.
LOCALIZED_DESCRIPTION_VISIBLE = 2000
LOCALIZED_DESCRIPTION_STORAGE = 6400


def _validate_localized(value, visible_max_length, guard):
    """Validate a value the owner may have written as a ``{lang: text}`` map.

    Plain text keeps exactly the limit it always had. A localized map is checked
    **per language**: each text runs through the same HTML / unsafe-scheme (and,
    for headlines, line-break) guard as a plain value would, and each must fit the
    visible limit on its own — three languages don't buy three times the length.

    The *raw* string is guarded too (the field's own `Safe*` `to_internal_value`
    ran first, and its `max_length` is the storage cap), so markup can't hide in a
    key, and a map whose JSON scaffolding overflows the column is a 400 rather
    than a PostgreSQL `DataError` at write time — SQLite would let it through
    locally (see the max_length note in the root CLAUDE.md).
    """
    localized = parse_localized(value)
    if localized is None:
        if len(value) > visible_max_length:
            raise serializers.ValidationError(
                f"Ensure this field has no more than {visible_max_length} characters."
            )
        return value
    for lang, text in localized.items():
        guard(text)
        if len(text) > visible_max_length:
            raise serializers.ValidationError(
                f"The {lang} text is longer than {visible_max_length} characters."
            )
    return value


class LocalizedHeadlineField(SafeHeadlineField):
    """A headline (or tag label) the owner may write as a ``{lang: text}`` map.

    ``max_length`` is what one language may say; the column is wide enough for all
    three. A multi-line (pretty-printed) map is rejected like any other headline
    with a line break in it — headlines flow into email Subject lines — so the map
    must be written on one line, which is how the form's example shows it.
    """

    def __init__(self, max_length, storage_max_length=LOCALIZED_HEADLINE_STORAGE, **kwargs):
        self.visible_max_length = max_length
        super().__init__(max_length=storage_max_length, **kwargs)

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return _validate_localized(value, self.visible_max_length, validate_headline)


class LocalizedTextField(SafeTextField):
    """A description the owner may write as a ``{lang: text}`` map (Markdown allowed)."""

    def __init__(self, max_length, storage_max_length=LOCALIZED_TEXT_STORAGE, **kwargs):
        self.visible_max_length = max_length
        super().__init__(max_length=storage_max_length, **kwargs)

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return _validate_localized(value, self.visible_max_length, validate_text)


# Characters a spreadsheet treats as the start of a formula (CSV injection).
_FORMULA_PREFIXES = ("=", "+", "-", "@")


def reject_spreadsheet_formula(value):
    """
    Reject text whose first non-space character would make a spreadsheet execute
    it as a formula if the data were ever exported to CSV (CSV injection).

    Applied to free-text fields imported via the bulk CSV upload (F-9): a row is
    rejected (so the user fixes the source) rather than silently mangled. The
    existing ``Safe*`` fields already strip HTML and line breaks; this adds the
    leading ``= + - @`` guard on top.
    """
    if value and value.lstrip()[:1] in _FORMULA_PREFIXES:
        raise serializers.ValidationError(
            "This field cannot start with =, +, - or @ (spreadsheet formula injection)."
        )
    return value


# Names a collection cannot take as its web address (``/c/<name>``): words that
# read as the product itself, its support, or one of its own routes. Reserved
# only on the server; the client learns it from the availability endpoint. There
# is deliberately no list of offensive words: a name that offends is removed
# after the fact, from the admin.
RESERVED_COLLECTION_SLUGS = frozenset(
    {
        "oiueei",
        "admin",
        "api",
        "www",
        "app",
        "soporte",
        "support",
        "help",
        "ayuda",
        "ajuda",
        "legal",
        "contact",
        "contacto",
        "login",
        "logout",
        "new",
        "nuevo",
        "nou",
        "edit",
        "static",
        "mail",
        "root",
        # The first segment of each kind's own address.
        *KIND_PREFIXES,
        "collections",
        "things",
        "share",
        "me",
        "demo",
    }
)

# Fragments no collection web address may contain anywhere, so that no group can
# pass for the product or its operator (``oiueei-soporte``, ``ayuda-oiueei``). A
# collection that already carries such a name keeps it: naming a collection what
# it already is is never refused.
RESERVED_COLLECTION_SLUG_FRAGMENTS = ("oiueei",)


_OPENING_HOURS_DAY_KEYS = {"0", "1", "2", "3", "4", "5", "6"}
_OPENING_HOURS_MAX_BLOCKS_PER_DAY = 4


def _parse_hhmm(value):
    """ "HH:MM" -> `datetime.time`. Raises ValueError on anything else — an
    out-of-range hour/minute included, since `time()` itself rejects those."""
    if not isinstance(value, str):
        raise ValueError("not a string")
    hour_str, _, minute_str = value.partition(":")
    if not minute_str:
        raise ValueError("not HH:MM")
    return datetime.strptime(f"{int(hour_str):02d}:{int(minute_str):02d}", "%H:%M").time()


def validate_opening_hours(value):
    """Validate + normalise per-weekday opening hours: an HOUR-unit shed's, or one of
    its things' own (``Thing.opening_hours``).

    ``value`` is ``{"0".."6": [["HH:MM","HH:MM"], ...]}`` — Django's own string
    form of ``weekday()`` (0=Mon…6=Sun) as the JSON key, each a list of that
    day's opening blocks. Missing key / empty list = closed that day. Blocks
    are sorted and must not overlap; each one's start must be strictly before
    its end. Raises ``ValidationError`` on any other shape.
    """
    if not isinstance(value, dict):
        raise serializers.ValidationError("Opening hours must be a day-keyed object.")
    cleaned = {}
    for key, blocks in value.items():
        if key not in _OPENING_HOURS_DAY_KEYS:
            raise serializers.ValidationError(f"'{key}' is not a day of the week (use 0-6).")
        if not isinstance(blocks, list):
            raise serializers.ValidationError(f"Day {key}: expected a list of time ranges.")
        if len(blocks) > _OPENING_HOURS_MAX_BLOCKS_PER_DAY:
            raise serializers.ValidationError(
                f"Day {key}: at most {_OPENING_HOURS_MAX_BLOCKS_PER_DAY} opening blocks."
            )
        parsed = []
        for block in blocks:
            if not isinstance(block, (list, tuple)) or len(block) != 2:
                raise serializers.ValidationError(f"Day {key}: each block is [start, end].")
            try:
                start, end = _parse_hhmm(block[0]), _parse_hhmm(block[1])
            except ValueError:
                raise serializers.ValidationError(f"Day {key}: times must be HH:MM.")
            if start >= end:
                raise serializers.ValidationError(
                    f"Day {key}: a block's start must be before its end."
                )
            parsed.append((start, end))
        parsed.sort()
        for (_start, end), (next_start, _end) in zip(parsed, parsed[1:]):
            if next_start < end:
                raise serializers.ValidationError(f"Day {key}: opening blocks overlap.")
        cleaned[key] = [[s.strftime("%H:%M"), e.strftime("%H:%M")] for s, e in parsed]
    return cleaned
