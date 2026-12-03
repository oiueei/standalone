"""Tell the Google Calendar sync that an ended reservation's event has to go.

The event of a reservation that simply ended stays in the curator's Google calendar
as what happened, and its ledger row is marked ``ended`` so the sync stops loading it.
If the reservation is deleted afterwards (above all because its requester erased their
account), nothing would know that event still carries their name. A ``post_delete``
receiver on ``BookingPeriod`` (wired in ``core.apps.CoreConfig.ready``) clears the
mark: the next pass loads the row again, finds no reservation behind it and deletes
the event. One indexed update per deleted reservation; it never calls Google, so the
booking flow still never waits on it.
"""

from django.db.models.signals import post_delete
from django.dispatch import receiver

from core.models import BookingPeriod
from core.models.google_calendar import GoogleCalendarEvent


@receiver(post_delete, sender=BookingPeriod, dispatch_uid="google_calendar.ended_booking_gone")
def _ended_booking_gone(sender, instance, **kwargs):
    GoogleCalendarEvent.objects.filter(booking_code=instance.code, ended=True).update(ended=False)
