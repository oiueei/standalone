"""The name a collection can take as its web address, ``/c/<name>``.

Three small tables, none of them a column of ``Collection``:

- ``CollectionSlug``: the names a collection has had. One is current; the rest
  are aliases that keep serving the collection, so a printed QR never breaks.
- ``CollectionSlugChange``: an append-only record of each change, the source of
  the periodic report of new names.
- ``RetiredSlug``: a name that was released, kept only as a SHA-256 digest until
  a quarantine ends, so nobody can take it over straight away.

Every write goes through ``core.services.collection_slugs``.
"""

from django.db import models
from django.utils import timezone

from core.utils import generate_id


class CollectionSlug(models.Model):
    """One name of one collection. ``slug`` is stored normalized (stripped,
    lowercase), so a plain ``unique`` is a case-insensitive one."""

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    slug = models.CharField(max_length=32, unique=True)
    collection = models.ForeignKey("Collection", on_delete=models.CASCADE, related_name="slugs")
    is_current = models.BooleanField(default=False)
    created = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "collection_slugs"
        constraints = [
            models.UniqueConstraint(
                fields=["collection"],
                condition=models.Q(is_current=True),
                name="one_current_slug_per_collection",
            ),
        ]

    def __str__(self):
        return f"{self.slug} ({'current' if self.is_current else 'alias'})"


class CollectionSlugChange(models.Model):
    """A change of a collection's name. Empty ``slug`` = the name was removed;
    empty ``previous`` = it had none. Deleted with its collection."""

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    collection = models.ForeignKey(
        "Collection", on_delete=models.CASCADE, related_name="slug_changes"
    )
    slug = models.CharField(max_length=32, blank=True, default="")
    previous = models.CharField(max_length=32, blank=True, default="")
    at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        app_label = "core"
        db_table = "collection_slug_changes"

    def __str__(self):
        return f"{self.previous or '-'} -> {self.slug or '-'}"


class RetiredSlug(models.Model):
    """A name under quarantine: the SHA-256 of the normalized text (never the
    text) and the day the quarantine ends."""

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    digest = models.CharField(max_length=64, unique=True)
    until = models.DateTimeField()

    class Meta:
        app_label = "core"
        db_table = "retired_slugs"

    def __str__(self):
        return f"{self.digest[:8]} until {self.until:%Y-%m-%d}"
