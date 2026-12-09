"""A calendar event's fields, apart from how the .ics writes them.

``event_fields`` says what each reservation is as an event (its UID, title,
description, place, when it starts and ends, whether it lasts all day or was
cancelled); ``_event_lines`` writes that as a VEVENT. The split must not change a
byte of the file: ``ics_before_split.ics`` was written by the export before it, for
the reservations built below (a loan, a rental with a deposit, a day reservation
with a note, an hourly one and a cancelled one), and the export must still write
exactly it.
"""

import datetime
from decimal import Decimal
from pathlib import Path

import pytest
import time_machine
from django.test import override_settings

from core.models import BookingPeriod, Collection, Thing, User
from core.services.calendar_export_service import build_calendar_export

pytestmark = pytest.mark.django_db

FIXTURE = Path(__file__).parent / "fixtures" / "ics_before_split.ics"
NOW = datetime.datetime(2026, 9, 10, 8, 30, tzinfo=datetime.timezone.utc)
TODAY = NOW.date()


@pytest.fixture
def every_kind_of_reservation(db):
    owner = User.objects.create(code="EFOWN1", email="owner@your-domain.test", name="Lala")
    lele = User.objects.create(code="EFREQ1", email="lele@your-domain.test", name="Lele")
    lili = User.objects.create(code="EFREQ2", email="lili@your-domain.test", name="")
    library = Collection.objects.create(
        code="EFLIB1",
        owner=owner,
        headline='{"en": "Tool library", "es": "Biblioteca de herramientas"}',
        kind=Collection.Kind.LIBRARY,
        allowed_thing_types=["LEND_THING", "RENT_THING"],
    )
    shed = Collection.objects.create(
        code="EFSHD1",
        owner=owner,
        headline="The shed",
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
    )

    def thing(code, kind, collection, **extra):
        made = Thing.objects.create(code=code, type=kind, owner=owner, **extra)
        collection.things.add(made)
        return made

    drill = thing("EFTH01", "LEND_THING", library, headline="Drill", location="Ateneu, 1r")
    saw = thing("EFTH02", "RENT_THING", library, headline="Saw; long, sharp")
    room = thing("EFTH03", "RESERVE_THING", shed, headline="Room")
    lathe = thing("EFTH04", "RESERVE_THING", shed, headline="Lathe")

    def booking(code, what, who, start, end, **extra):
        return BookingPeriod.objects.create(
            code=code,
            thing_code=what,
            thing_type=what.type,
            requester_code=who,
            requester_email=who.email,
            owner_code=owner,
            start_date=start,
            end_date=end,
            status=extra.pop("status", BookingPeriod.Status.ACCEPTED),
            **extra,
        )

    day = datetime.timedelta(days=1)
    booking("EFBK01", drill, lele, TODAY + 2 * day, TODAY + 9 * day)
    booking("EFBK02", saw, lili, TODAY + 3 * day, TODAY + 5 * day, deposit_amount=Decimal("20"))
    booking("EFBK03", saw, lele, TODAY + 6 * day, TODAY + 8 * day, quantity=3)
    booking("EFBK04", room, lele, TODAY + 4 * day, TODAY + 6 * day, project_note="A repair café")
    booking(
        "EFBK05",
        lathe,
        lili,
        TODAY + day,
        TODAY + 2 * day,
        start_time=datetime.time(17, 0),
        end_time=datetime.time(21, 0),
    )
    booking(
        "EFBK06",
        room,
        lili,
        TODAY + 10 * day,
        TODAY + 11 * day,
        status=BookingPeriod.Status.CANCELLED,
    )
    return library, shed


@override_settings(TIME_ZONE="Europe/Madrid", EMAIL_LANGUAGE="en")
def test_the_ics_is_written_byte_for_byte_as_before_the_split(every_kind_of_reservation):
    library, shed = every_kind_of_reservation

    with time_machine.travel(NOW, tick=False):
        written = b"".join(build_calendar_export(c)[0] for c in (library, shed))

    assert written == FIXTURE.read_bytes()


@pytest.mark.parametrize(
    ("lang", "deposit"),
    [("en", "Deposit: €20"), ("es", "Fianza: 20 €"), ("ca", "Dipòsit: 20 €")],
)
def test_a_rentals_deposit_is_written_as_the_language_writes_money(
    every_kind_of_reservation, lang, deposit
):
    library, _ = every_kind_of_reservation

    with override_settings(EMAIL_LANGUAGE=lang), time_machine.travel(NOW, tick=False):
        written = build_calendar_export(library)[0].decode()

    # Unfolded: the writer breaks long lines.
    assert deposit in written.replace("\r\n ", "")
