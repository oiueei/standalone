from django.db import models
from django.utils import timezone

from core.services.contact_seal import seal, unseal
from core.utils import generate_id

from .collection import Collection
from .user import User


class GoogleCalendarLink(models.Model):
    """One person of a collection's team with their own Google Calendar connected to it.

    The calendar is one OIUEEI created in their account for this collection
    (``calendar_id``); the sync puts each of the collection's reservations there, as
    the ``.ics`` describes them. ``refresh_token`` is kept **sealed**
    (``core.services.contact_seal``), never readable in the column. Deleting the
    collection or the account deletes the link (and its ledger) with it.

    ``status`` turns ``BROKEN`` when Google refuses the token (revoked from the Google
    account, or expired): the sync stops for it until the person connects again.
    """

    class Status(models.TextChoices):
        OK = "OK", "OK"
        BROKEN = "BROKEN", "Broken"

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    collection = models.ForeignKey(
        Collection, on_delete=models.CASCADE, related_name="google_calendar_links"
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="google_calendar_links")
    refresh_token = models.TextField()
    calendar_id = models.CharField(max_length=255)
    connected_at = models.DateTimeField(default=timezone.now)
    last_synced_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.OK)

    class Meta:
        app_label = "core"
        db_table = "google_calendar_links"
        constraints = [
            models.UniqueConstraint(
                fields=["collection", "user"], name="one_google_calendar_per_curator"
            )
        ]

    def __str__(self):
        return f"{self.collection_id} → Google ({self.user_id})"

    def keep_refresh_token(self, token):
        """Store the token sealed (not saved: the caller saves)."""
        self.refresh_token = seal({"refresh_token": token})

    def opened_refresh_token(self):
        """The token, or ``""`` when it cannot be opened (``SECRET_KEY`` rotated)."""
        return (unseal(self.refresh_token) or {}).get("refresh_token", "")


class GoogleCalendarEvent(models.Model):
    """What the sync last put in a linked calendar for one reservation.

    ``booking_code`` is a plain code, **not a foreign key**: when a reservation is
    deleted (its requester's account erased, say) the sync still has to find its event
    and take it out. ``fingerprint`` is the SHA-256 of the event's fields
    (``calendar_export_service.event_fields``): an unchanged one is not sent again.

    ``ended`` marks the event of a reservation that simply ended: it stays in Google
    as what happened, and the sync no longer loads its row. Deleting the reservation
    clears the mark (a ``post_delete`` receiver on ``BookingPeriod``), so the next
    pass finds the row again, no reservation behind it, and takes the event out.
    """

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    link = models.ForeignKey(GoogleCalendarLink, on_delete=models.CASCADE, related_name="events")
    booking_code = models.CharField(max_length=6, db_index=True)
    fingerprint = models.CharField(max_length=64)
    # db_default: the previous release's dynos insert without naming the column
    # while the release phase runs.
    ended = models.BooleanField(default=False, db_default=False)

    class Meta:
        app_label = "core"
        db_table = "google_calendar_events"
        constraints = [
            models.UniqueConstraint(
                fields=["link", "booking_code"], name="one_google_event_per_booking"
            )
        ]

    def __str__(self):
        return f"{self.link_id}:{self.booking_code}"
