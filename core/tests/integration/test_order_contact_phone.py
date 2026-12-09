"""The contact phone of an order.

A studio may ask whoever orders for a phone number, and then it is required: an order
without one is refused. It is kept like a reservation's phone (sealed, in the same
column), reaches whoever manages the order and nobody else, never travels in an email
or a calendar file, is blank from the day after the order and is emptied for good by
``purge_expired_data``.
"""

from datetime import timedelta
from io import StringIO

import pytest
from django.core import mail
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User
from core.services.calendar_export_service import build_calendar_export
from core.services.contact_seal import seal_phone, unseal_phone

pytestmark = pytest.mark.django_db

REQUEST_URL = "/api/v1/things/{}/request/"
COLLECTIONS_URL = "/api/v1/collections/"
OWNER_BOOKINGS_URL = "/api/v1/owner-bookings/"
PHONE = "600 123 456"


def _client(who):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(who).access_token}")
    return client


def _today():
    return timezone.localdate()


@pytest.fixture
def studio(user, user2):
    """A studio that asks for the phone, a cheesecake in it, and a member (user2)."""
    collection = Collection.objects.create(
        code="PHST01",
        owner=user,
        headline="Obrador",
        kind=Collection.Kind.STUDIO,
        allowed_thing_types=["ORDER_THING"],
        reservation_asks_phone=True,
    )
    collection.invites.add(user2)
    cake = Thing.objects.create(
        code="PHCK01",
        type=Thing.Type.ORDER_THING,
        owner=user,
        headline="Tarta de queso",
        order_notice_days=2,
        order_max_quantity=4,
    )
    collection.things.add(cake)
    return {"collection": collection, "cake": cake, "owner": user, "member": user2}


def _order(studio, **extra):
    return _client(studio["member"]).post(
        REQUEST_URL.format(studio["cake"].code),
        {
            "day": (_today() + timedelta(days=5)).isoformat(),
            "quantity": 1,
            "collection_code": studio["collection"].code,
            **extra,
        },
        format="json",
    )


def _stored(res):
    return unseal_phone(BookingPeriod.objects.get(code=res.data["booking_code"]).contact_phone)


def _order_row(studio, *, day, phone=PHONE):
    return BookingPeriod.objects.create(
        thing_code=studio["cake"],
        thing_type=Thing.Type.ORDER_THING,
        requester_code=studio["member"],
        requester_email=studio["member"].email,
        owner_code=studio["owner"],
        start_date=day,
        end_date=day + timedelta(days=1),
        contact_phone=seal_phone(phone),
    )


class TestTheSwitch:
    def test_a_studio_can_turn_it_on_when_it_is_created(self, authenticated_client):
        res = authenticated_client.post(
            COLLECTIONS_URL,
            {"headline": "Studio", "kind": "STUDIO", "reservation_asks_phone": True},
            format="json",
        )

        assert res.status_code == 201, res.data
        assert Collection.objects.get(code=res.data["code"]).reservation_asks_phone is True

    def test_a_studio_can_change_it_when_it_is_edited(self, authenticated_client, studio):
        res = authenticated_client.patch(
            f"{COLLECTIONS_URL}{studio['collection'].code}/",
            {"reservation_asks_phone": False},
            format="json",
        )

        assert res.status_code == 200, res.data
        studio["collection"].refresh_from_db()
        assert studio["collection"].reservation_asks_phone is False

    @pytest.mark.parametrize("kind", ["STALL", "LIBRARY", "POOL", "SWAP"])
    def test_any_other_kind_still_refuses_it(self, authenticated_client, kind):
        res = authenticated_client.post(
            COLLECTIONS_URL,
            {"headline": "Group", "kind": kind, "reservation_asks_phone": True},
            format="json",
        )

        assert res.status_code == 400
        assert "reservation_asks_phone" in res.data
        assert not Collection.objects.filter(headline="Group").exists()

    def test_the_thing_tells_the_order_page_to_ask(self, studio):
        res = _client(studio["member"]).get(
            f"/api/v1/things/{studio['cake'].code}/?collection={studio['collection'].code}"
        )

        assert res.data["collection_reservation_asks_phone"] is True


class TestPlacingTheOrder:
    def test_an_order_without_a_phone_is_refused_on_its_field_and_creates_nothing(self, studio):
        res = _order(studio)

        assert res.status_code == 400
        assert "contact_phone" in res.data
        assert res.data["code"] == "phone_required"
        assert not BookingPeriod.objects.exists()

    def test_a_blank_phone_is_the_same_as_none(self, studio):
        res = _order(studio, contact_phone="   ")

        assert res.status_code == 400
        assert res.data["code"] == "phone_required"
        assert not BookingPeriod.objects.exists()

    def test_with_a_phone_it_is_saved_sealed(self, studio):
        res = _order(studio, contact_phone=PHONE)

        assert res.status_code == 201, res.data
        assert _stored(res) == PHONE
        raw = BookingPeriod.objects.get(code=res.data["booking_code"]).contact_phone
        assert raw and PHONE not in raw

    def test_something_that_is_not_a_number_is_refused_on_its_field(self, studio):
        res = _order(studio, contact_phone="call me")

        assert res.status_code == 400
        assert "contact_phone" in res.data
        assert res.data.get("code") != "phone_required"
        assert not BookingPeriod.objects.exists()

    def test_a_studio_that_does_not_ask_takes_the_order_and_keeps_no_number(self, studio):
        Collection.objects.filter(pk=studio["collection"].pk).update(reservation_asks_phone=False)

        without = _order(studio)
        assert without.status_code == 201, without.data
        BookingPeriod.objects.all().delete()
        sent = _order(studio, contact_phone=PHONE)

        assert sent.status_code == 201, sent.data
        assert BookingPeriod.objects.get(code=sent.data["booking_code"]).contact_phone == ""


class TestWhoReadsIt:
    def test_whoever_manages_the_order_receives_it(self, api_client, studio):
        _order_row(studio, day=_today() + timedelta(days=3))

        res = _client(studio["owner"]).get(OWNER_BOOKINGS_URL)

        assert [row["contact_phone"] for row in res.data["results"]] == [PHONE]

    def test_the_person_who_ordered_does_not_get_it_back_in_their_own_list(self, studio):
        _order_row(studio, day=_today() + timedelta(days=3))

        res = _client(studio["member"]).get("/api/v1/my-bookings/")

        assert res.status_code == 200
        assert all("contact_phone" not in row for row in res.data["results"])

    def test_it_is_served_through_the_day_of_the_order(self, studio):
        _order_row(studio, day=_today())

        res = _client(studio["owner"]).get(OWNER_BOOKINGS_URL)

        assert res.data["results"][0]["contact_phone"] == PHONE

    def test_the_day_after_the_order_it_comes_back_empty_though_nothing_deleted_it(self, studio):
        row = _order_row(studio, day=_today() - timedelta(days=1))

        res = _client(studio["owner"]).get(OWNER_BOOKINGS_URL)

        assert res.data["results"][0]["contact_phone"] == ""
        assert BookingPeriod.objects.get(pk=row.pk).contact_phone != ""


class TestItIsDeletedForGood:
    def test_the_purge_empties_the_phone_of_an_order_whose_day_has_passed(self, studio):
        old = _order_row(studio, day=_today() - timedelta(days=1))
        live = _order_row(studio, day=_today() + timedelta(days=4))

        call_command("purge_expired_data", "--commit", stdout=StringIO())

        old.refresh_from_db()
        live.refresh_from_db()
        assert old.contact_phone == ""
        assert unseal_phone(live.contact_phone) == PHONE


class TestTheNumberStaysOutOfEveryEmailAndFile:
    def test_the_notice_says_a_number_was_left_but_never_prints_it(self, studio):
        mail.outbox.clear()

        res = _order(studio, contact_phone=PHONE)

        assert res.status_code == 201, res.data
        notice = next(m for m in mail.outbox if studio["owner"].email in m.to)
        assert "They left a contact phone number" in notice.body
        assert "Requests to me" in notice.body
        assert not any(PHONE in m.body or "600123456" in m.body for m in mail.outbox)
        assert not any(PHONE in str(m.alternatives) for m in mail.outbox)

    def test_the_notice_has_no_such_line_when_the_studio_does_not_ask(self, studio):
        Collection.objects.filter(pk=studio["collection"].pk).update(reservation_asks_phone=False)
        mail.outbox.clear()

        _order(studio)

        notice = next(m for m in mail.outbox if studio["owner"].email in m.to)
        assert "contact phone number" not in notice.body

    def test_the_requester_confirmation_carries_neither_the_line_nor_the_number(self, studio):
        mail.outbox.clear()

        _order(studio, contact_phone=PHONE)

        confirmation = next(m for m in mail.outbox if studio["member"].email in m.to)
        assert "contact phone number" not in confirmation.body
        assert PHONE not in confirmation.body

    def test_the_calendar_file_does_not_carry_it(self, studio):
        row = _order_row(studio, day=_today() + timedelta(days=3))
        BookingPeriod.objects.filter(pk=row.pk).update(status=BookingPeriod.Status.ACCEPTED)

        ics, count, _ = build_calendar_export(studio["collection"], studio["owner"])

        assert count == 1
        assert b"600 123 456" not in ics
        assert b"600123456" not in ics

    def test_the_other_languages_say_it_too_without_the_number(self, studio):
        User.objects.filter(pk=studio["owner"].pk).update(language="es")
        mail.outbox.clear()

        _order(studio, contact_phone=PHONE)

        notice = next(m for m in mail.outbox if studio["owner"].email in m.to)
        assert "teléfono de contacto" in notice.body
        assert PHONE not in notice.body
