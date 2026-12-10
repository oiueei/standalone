"""How a pool's shared things were used, and will be: by person and by thing, per month.

For each month asked for, and for each shared thing of the pool:

- **use by person**: how much each member holds of it that month, in the thing's own
  unit (days for a thing booked by days, hours for one booked by hours), most first;
- **occupancy**: the time booked over the time of the month, as a percentage.

And in total, each member's use across the pool's things, in hours (a day counts 24).
Only ACCEPTED bookings count — a cancelled one, a pending request to give one up and a
declined one hold nothing — and a booking that runs across the turn of a month counts
in each month the part that falls in it (``BookingPeriod.span``).
"""

from collections import defaultdict
from datetime import date, datetime, time, timedelta

from core.models import BookingPeriod, Thing


def month_bounds(year, month):
    """``[first day 00:00, first day of the next month 00:00)`` as naive datetimes."""
    start = datetime(year, month, 1)
    following = date(year + (month == 12), month % 12 + 1, 1)
    return start, datetime.combine(following, time.min)


def default_months(today):
    """The month before ``today``'s and the one after it, as ``(year, month)``."""
    first = today.replace(day=1)
    previous = first - timedelta(days=1)
    following = first + timedelta(days=32)
    return [(previous.year, previous.month), (following.year, following.month)]


def _overlap_hours(span, bounds):
    start, end = max(span[0], bounds[0]), min(span[1], bounds[1])
    return max(0.0, (end - start).total_seconds() / 3600)


def month_stats(collection, year, month):
    """The figures of one month for ``collection`` (a pool), as a JSON-ready dict."""
    bounds = month_bounds(year, month)
    month_hours = (bounds[1] - bounds[0]).total_seconds() / 3600
    things = list(collection.things.filter(type=Thing.Type.ASSET_THING).order_by("created", "code"))
    bookings = (
        BookingPeriod.objects.filter(
            thing_code__in=things,
            status=BookingPeriod.Status.ACCEPTED,
            start_date__lt=bounds[1].date(),
            end_date__gte=bounds[0].date(),
        )
        .select_related("requester_code")
        .order_by("code")
    )
    hours = defaultdict(lambda: defaultdict(float))  # thing code -> person code -> hours
    names = {}
    for booking in bookings:
        held = _overlap_hours(booking.span(), bounds)
        if held:
            hours[booking.thing_code_id][booking.requester_code_id] += held
            names[booking.requester_code_id] = booking.requester_code.name or None

    def ranked(by_person, divisor):
        rows = [
            {"code": code, "name": names[code], "amount": round(value / divisor, 1)}
            for code, value in by_person.items()
        ]
        return sorted(rows, key=lambda row: (-row["amount"], row["name"] or "", row["code"]))

    per_thing = []
    total = defaultdict(float)
    for thing in things:
        by_person = hours[thing.code]
        for code, value in by_person.items():
            total[code] += value
        per_day = thing.asset_unit == Thing.AssetUnit.DAY
        per_thing.append(
            {
                "code": thing.code,
                "headline": thing.headline,
                "unit": thing.asset_unit,
                "usage": ranked(by_person, 24 if per_day else 1),
                "occupancy": round(100 * sum(by_person.values()) / month_hours, 1),
            }
        )
    return {
        "month": f"{year:04d}-{month:02d}",
        "things": per_thing,
        "total": {"unit": "HOUR", "usage": ranked(total, 1)},
    }
