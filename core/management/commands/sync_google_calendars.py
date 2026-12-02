"""Bring every connected Google Calendar up to date with its collection's reservations.

Run every 10 minutes (Heroku Scheduler or cron). Each link in ``OK`` is synced on its
own (``google_calendar_service.sync_link``): one that fails never stops the others,
a link whose token Google refuses turns ``BROKEN`` and is left alone until its
curator connects again, and a link of someone who no longer runs the collection is
revoked and deleted. Without ``GOOGLE_CALENDAR_CLIENT_ID`` and
``GOOGLE_CALENDAR_CLIENT_SECRET`` it does nothing, and says so.

Nothing in the booking flow calls Google: this pass compares what there is with what
was sent, so a Google that is down delays a calendar and never a reservation.
"""

import logging

from django.core.management.base import BaseCommand

from core.models.google_calendar import GoogleCalendarLink
from core.services.google_calendar_service import google_calendar_enabled, sync_link

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Sync each collection's reservations to its connected Google calendars."

    def handle(self, *args, **options):
        if not google_calendar_enabled():
            self.stdout.write("Google Calendar is not configured here: nothing to do.")
            return
        links = GoogleCalendarLink.objects.filter(status=GoogleCalendarLink.Status.OK)
        totals = {"links": 0, "put": 0, "deleted": 0, "broken": 0, "dropped": 0, "failed": 0}
        for link in links.select_related("collection", "user"):
            totals["links"] += 1
            try:
                result = sync_link(link)
            except Exception:  # noqa: BLE001 — one link never stops the others
                logger.exception("Google Calendar sync failed for link %s", link.code)
                totals["failed"] += 1
                continue
            totals["put"] += result["put"]
            totals["deleted"] += result["deleted"]
            if result["dropped"]:
                totals["dropped"] += 1
            elif result["broken"]:
                totals["broken"] += 1
            elif result["error"]:
                totals["failed"] += 1
        self.stdout.write(
            "Links: {links} · put: {put} · deleted: {deleted} · broken: {broken} · "
            "dropped (no longer curators): {dropped} · "
            "left for the next pass: {failed}".format(**totals)
        )
