"""The web address of a collection, ``/c/<name>``: the only door that writes it.

A name is optional and belongs to one collection. It is normalized (stripped and
lowercased) before anything is judged, so what is stored, compared and made unique
is always the lowercase form. Renaming keeps the old name as an alias that still
serves the collection; releasing a name (the row is deleted, for whatever reason)
quarantines it by digest for ``SLUG_QUARANTINE_DAYS``.

``set_slug`` is the one writer; the rest read.
"""

import hashlib
import re
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models.signals import pre_delete
from django.dispatch import receiver
from django.utils import timezone

from core.models import Collection, CollectionSlug, CollectionSlugChange, RetiredSlug
from core.validators import RESERVED_COLLECTION_SLUG_FRAGMENTS, RESERVED_COLLECTION_SLUGS

SLUG_MIN_LENGTH = 3
SLUG_MAX_LENGTH = 32
SLUG_QUARANTINE_DAYS = 90
SLUG_CHANGES_PER_WINDOW = 3
SLUG_CHANGE_WINDOW_DAYS = 30
SLUG_MAX_ALIASES = 10

_FORMAT = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


class SlugRefused(Exception):
    """A name was refused; ``code`` is one of ``format``, ``reserved``, ``taken``,
    ``limit`` or ``too_many``, for the client to translate."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def normalize_slug(raw):
    """What a typed name is judged and stored as: stripped and lowercase."""
    return (raw or "").strip().lower()


def slug_format_error(slug):
    """``"format"`` unless ``slug`` (already normalized) is 3 to 32 characters of
    ``a-z``, ``0-9`` and single hyphens, never at either end; otherwise ``None``."""
    if SLUG_MIN_LENGTH <= len(slug) <= SLUG_MAX_LENGTH and _FORMAT.fullmatch(slug):
        return None
    return "format"


def _digest(slug):
    return hashlib.sha256(slug.encode("utf-8")).hexdigest()


def _is_quarantined(slug, now):
    return RetiredSlug.objects.filter(digest=_digest(slug), until__gt=now).exists()


def _changes_in_window(collection, now):
    since = now - timedelta(days=SLUG_CHANGE_WINDOW_DAYS)
    return CollectionSlugChange.objects.filter(collection=collection, at__gt=since).count()


def slug_refusal(slug, collection, *, now=None):
    """Why ``collection`` cannot take ``slug`` as its name, or ``None`` if it can.

    ``slug`` is normalized here. The empty string means removing the name. Naming
    the collection what it already is counts as nothing to refuse. Codes:
    ``format``, ``reserved``, ``taken`` (another collection's, or in quarantine:
    nobody is told a collection was deleted), ``limit`` (too many changes lately)
    and ``too_many`` (a new name would exceed the aliases a collection may keep).

    With ``collection=None`` only whether anyone could take the name is judged
    (format, reserved, taken): there is no current name, window or alias to weigh.
    """
    now = now or timezone.now()
    slug = normalize_slug(slug)
    current = collection.current_slug() if collection is not None else None
    if collection is not None and slug == (current or ""):
        return None
    own_alias = False
    if slug:
        if slug_format_error(slug):
            return "format"
        if slug in RESERVED_COLLECTION_SLUGS:
            return "reserved"
        if any(fragment in slug for fragment in RESERVED_COLLECTION_SLUG_FRAGMENTS):
            return "reserved"
        row = CollectionSlug.objects.filter(slug=slug).values_list("collection_id", flat=True)
        owner = row.first()
        if owner is not None and (collection is None or owner != collection.pk):
            return "taken"
        own_alias = owner is not None
        if not own_alias and _is_quarantined(slug, now):
            return "taken"
    if collection is None:
        return None
    if _changes_in_window(collection, now) >= SLUG_CHANGES_PER_WINDOW:
        return "limit"
    if slug and not own_alias:
        aliases = collection.slugs.filter(is_current=False).count() + (1 if current else 0)
        if aliases > SLUG_MAX_ALIASES:
            return "too_many"
    return None


def set_slug(collection, raw, *, now=None):
    """Give ``collection`` the name ``raw`` (empty removes it); raise ``SlugRefused``.

    Naming it what it already is changes nothing and records nothing (returns
    ``None``). The old name becomes an alias; going back to one of the
    collection's own aliases makes it current again instead of creating a row.
    Returns the ``CollectionSlugChange`` it wrote.
    """
    now = now or timezone.now()
    slug = normalize_slug(raw)
    with transaction.atomic():
        # Serialize the writers of one collection so the limits are counted
        # against what is really there.
        Collection.objects.select_for_update().get(pk=collection.pk)
        collection.__dict__.pop("_prefetched_objects_cache", None)
        refusal = slug_refusal(slug, collection, now=now)
        if refusal:
            raise SlugRefused(refusal)
        current_row = collection.slugs.filter(is_current=True).first()
        previous = current_row.slug if current_row else ""
        if slug == previous:
            return None
        try:
            with transaction.atomic():
                if current_row:
                    current_row.is_current = False
                    current_row.save(update_fields=["is_current"])
                if slug:
                    alias = collection.slugs.filter(slug=slug).first()
                    if alias:
                        alias.is_current = True
                        alias.save(update_fields=["is_current"])
                    else:
                        CollectionSlug.objects.create(
                            slug=slug, collection=collection, is_current=True, created=now
                        )
        except IntegrityError:
            raise SlugRefused("taken") from None
        return CollectionSlugChange.objects.create(
            collection=collection, slug=slug, previous=previous, at=now
        )


def resolve_slug(raw):
    """``(collection, is_alias)`` for the collection a name serves, else ``None``."""
    slug = normalize_slug(raw)
    if slug_format_error(slug):
        return None
    row = CollectionSlug.objects.select_related("collection").filter(slug=slug).first()
    if row is None:
        return None
    return row.collection, not row.is_current


def recently_named(since, until):
    """Every change of name with ``since <= at < until``, oldest first.

    Nothing is left out: ``is_onboarding`` and ``owner_code`` come with each one
    so whoever reports on them decides what to filter.
    """
    changes = (
        CollectionSlugChange.objects.filter(at__gte=since, at__lt=until)
        .select_related("collection")
        .order_by("at", "code")
    )
    return [
        {
            "at": change.at,
            "collection_code": change.collection_id,
            "kind": change.collection.kind,
            "visibility": change.collection.visibility,
            "owner_code": change.collection.owner_id,
            "is_onboarding": change.collection.is_onboarding,
            "slug": change.slug,
            "previous": change.previous,
        }
        for change in changes
    ]


@receiver(pre_delete, sender=CollectionSlug, dispatch_uid="collection_slugs.quarantine")
def _quarantine_released_name(sender, instance, **kwargs):
    """A name whose row goes, however it goes (the collection, the account, the
    admin), is kept as a digest for ``SLUG_QUARANTINE_DAYS``. The text is not kept."""
    until = timezone.now() + timedelta(days=SLUG_QUARANTINE_DAYS)
    retired, created = RetiredSlug.objects.get_or_create(
        digest=_digest(instance.slug), defaults={"until": until}
    )
    if not created and retired.until < until:
        retired.until = until
        retired.save(update_fields=["until"])
