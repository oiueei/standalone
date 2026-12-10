"""ORDER_THING — things made to order in a studio.

Whoever orders asks for a number of a thing for a day, with an optional note;
whoever runs the studio accepts or declines, as with a sale. What sets an order
apart is that the thing is a catalogue entry, not a unit: it never changes status
nor hands, and two orders for the same day never clash. An accepted order may be
cancelled by either side until the day before it; a pending one can be decided until
its day is over.
"""

from datetime import timedelta

import pytest
from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User
from core.models.notification import InAppNotification
from core.models.transfer import ThingTransfer
from core.services.booking_service import BookingRequestError, cancel_order
from core.services.calendar_export_service import build_calendar_export
from core.services.google_calendar_service import _desired_events

pytestmark = pytest.mark.django_db

REQUEST_URL = "/api/v1/things/{}/request/"
CANCEL_URL = "/api/v1/bookings/{}/cancel/"
ACCEPT_URL = "/api/v1/bookings/{}/accept/"


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


def _today():
    return timezone.localdate()


@pytest.fixture
def studio(user, user2):
    """Lala's studio (``user``, its founder) with a cheesecake ordered two days ahead,
    at most four at a time; Lele (``user2``) and Lili are members."""
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    collection = Collection.objects.create(
        code="STUD01",
        owner=user,
        headline="Obrador",
        kind=Collection.Kind.STUDIO,
        allowed_thing_types=["ORDER_THING"],
    )
    collection.invites.add(user2, lili)
    cake = Thing.objects.create(
        code="CAKE01",
        type=Thing.Type.ORDER_THING,
        owner=user,
        headline="Tarta de queso",
        fee="18.00",
        order_notice_days=2,
        order_max_quantity=4,
    )
    collection.things.add(cake)
    return {"collection": collection, "cake": cake, "owner": user, "member": user2, "lili": lili}


def _order(client, thing, day, quantity=1, note=""):
    return client.post(
        REQUEST_URL.format(thing.code),
        {"day": day.isoformat(), "quantity": quantity, "note": note},
        format="json",
    )


def _booking(thing, requester, day, *, status=BookingPeriod.Status.ACCEPTED, quantity=1):
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type=thing.type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=thing.owner,
        start_date=day,
        end_date=day + timedelta(days=1),
        quantity=quantity,
        status=status,
    )


class TestPlacingAnOrder:
    def test_an_order_waits_for_the_studio_with_its_day_quantity_and_note(self, studio):
        day = _today() + timedelta(days=5)

        response = _order(_client(studio["member"]), studio["cake"], day, 3, "Sin azúcar")

        assert response.status_code == 201, response.data
        assert response.data["day"] == day.isoformat()
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert booking.status == BookingPeriod.Status.PENDING
        assert (booking.start_date, booking.end_date) == (day, day + timedelta(days=1))
        assert booking.quantity == 3
        assert booking.project_note == "Sin azúcar"
        # Nothing about the thing moves: it is still on offer to everyone else.
        studio["cake"].refresh_from_db()
        assert studio["cake"].status == Thing.Status.ACTIVE

    def test_the_team_is_asked_with_how_many_the_day_and_the_note(self, studio):
        day = _today() + timedelta(days=5)

        _order(_client(studio["member"]), studio["cake"], day, 3, "Sin azúcar")

        to_owner = [m for m in mail.outbox if m.to == [studio["owner"].email]]
        assert len(to_owner) == 1
        body = to_owner[0].body
        assert "has placed an order for '3 × Tarta de queso'" in body
        assert f"for {day:%d/%m/%Y}" in body
        assert "Sin azúcar" in body
        notice = InAppNotification.objects.get(
            user=studio["owner"], type=InAppNotification.Type.BOOKING_REQUESTED
        )
        assert notice.payload["day"] == day.isoformat()
        assert notice.payload["quantity"] == 3
        assert "start_date" not in notice.payload

    @pytest.mark.parametrize(
        ("lang", "sentence"),
        [
            ("es", "Tu solicitud de encargo para '3 × Tarta de queso' el {day} se ha enviado."),
            (
                "ca",
                "La teva sol·licitud d'encàrrec per a '3 × Tarta de queso' el {day} s'ha enviat.",
            ),
            ("en", "Your order request for '3 × Tarta de queso' on {day} has been sent."),
        ],
    )
    def test_the_requesters_copy_says_the_day_without_a_second_for(self, studio, lang, sentence):
        studio["member"].language = lang
        studio["member"].save(update_fields=["language"])
        day = _today() + timedelta(days=5)

        _order(_client(studio["member"]), studio["cake"], day, 3)

        (sent,) = [m for m in mail.outbox if m.to == [studio["member"].email]]
        assert sentence.format(day=f"{day:%d/%m/%Y}") in sent.body

    @pytest.mark.parametrize("quantity", [0, 5])
    def test_a_quantity_outside_one_to_the_maximum_is_refused(self, studio, quantity):
        response = _order(
            _client(studio["member"]), studio["cake"], _today() + timedelta(days=5), quantity
        )

        assert response.status_code == 400
        assert response.data["code"] == "quantity_invalid"
        assert response.data["params"] == {"max": 4}
        assert not BookingPeriod.objects.exists()

    def test_the_maximum_itself_is_accepted(self, studio):
        response = _order(
            _client(studio["member"]), studio["cake"], _today() + timedelta(days=5), 4
        )

        assert response.status_code == 201, response.data
        assert BookingPeriod.objects.get(code=response.data["booking_code"]).quantity == 4

    def test_a_day_inside_the_notice_is_refused_and_the_first_day_after_it_is_not(self, studio):
        client = _client(studio["member"])

        too_soon = _order(client, studio["cake"], _today() + timedelta(days=1))
        first_day = _order(client, studio["cake"], _today() + timedelta(days=2))

        assert too_soon.status_code == 400
        assert too_soon.data["code"] == "order_too_soon"
        assert too_soon.data["params"] == {"days": 2}
        assert first_day.status_code == 201, first_day.data

    def test_with_no_notice_an_order_can_be_for_today(self, studio):
        studio["cake"].order_notice_days = 0
        studio["cake"].save()

        response = _order(_client(studio["member"]), studio["cake"], _today())

        assert response.status_code == 201, response.data
        order = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert (order.start_date, order.status) == (_today(), "PENDING")

    def test_a_day_more_than_a_year_ahead_is_refused_and_a_year_is_not(self, studio):
        client = _client(studio["member"])

        too_far = _order(client, studio["cake"], _today() + timedelta(days=366))
        a_year = _order(client, studio["cake"], _today() + timedelta(days=365))

        assert too_far.status_code == 400
        assert too_far.data["code"] == "order_too_far"
        assert a_year.status_code == 201, a_year.data

    def test_a_day_in_the_pause_is_refused(self, studio):
        day = _today() + timedelta(days=5)
        studio["cake"].paused_from = day
        studio["cake"].paused_until = day
        studio["cake"].save()

        before = _order(_client(studio["lili"]), studio["cake"], day - timedelta(days=1))
        response = _order(_client(studio["member"]), studio["cake"], day)
        after = _order(_client(studio["member"]), studio["cake"], day + timedelta(days=1))

        assert before.status_code == 201, before.data
        assert response.status_code == 409
        assert response.data["code"] == "thing_paused"
        assert after.status_code == 201, after.data

    def test_one_pending_order_per_person_and_thing(self, studio):
        client = _client(studio["member"])
        _order(client, studio["cake"], _today() + timedelta(days=5))

        second = _order(client, studio["cake"], _today() + timedelta(days=9))

        assert second.status_code == 409
        assert second.data["code"] == "already_requested"

    def test_a_pending_order_of_another_thing_stops_nothing(self, studio):
        bread = Thing.objects.create(
            code="BRED01", type=Thing.Type.ORDER_THING, owner=studio["owner"], headline="Pan"
        )
        studio["collection"].things.add(bread)
        _booking(bread, studio["member"], _today() + timedelta(days=5), status="PENDING")

        response = _order(_client(studio["member"]), studio["cake"], _today() + timedelta(days=5))

        assert response.status_code == 201, response.data

    def test_another_order_once_the_first_is_decided(self, studio):
        _booking(studio["cake"], studio["member"], _today() + timedelta(days=5))

        response = _order(_client(studio["member"]), studio["cake"], _today() + timedelta(days=9))

        assert response.status_code == 201, response.data
        orders = BookingPeriod.objects.filter(
            thing_code=studio["cake"], requester_code=studio["member"]
        )
        assert orders.count() == 2
        assert orders.get(code=response.data["booking_code"]).status == "PENDING"

    def test_somebody_outside_the_group_cannot_order(self, studio):
        outsider = User.objects.create(code="OUTS01", email="lulu@your-domain.test", name="Lulu")
        studio["collection"].visibility = Collection.Visibility.PUBLIC
        studio["collection"].save()

        response = _order(_client(outsider), studio["cake"], _today() + timedelta(days=5))

        assert response.status_code == 403
        assert response.data["code"] == "not_a_member"


class TestDecidingAnOrder:
    def test_two_people_ordering_for_the_same_day_are_both_accepted(self, studio):
        day = _today() + timedelta(days=5)
        lele = _order(_client(studio["member"]), studio["cake"], day, 2).data["booking_code"]
        lili = _order(_client(studio["lili"]), studio["cake"], day, 4).data["booking_code"]
        owner = _client(studio["owner"])

        assert owner.post(ACCEPT_URL.format(lele)).status_code == 200
        assert owner.post(ACCEPT_URL.format(lili)).status_code == 200

        statuses = set(BookingPeriod.objects.values_list("status", flat=True))
        assert statuses == {BookingPeriod.Status.ACCEPTED}

    def test_accepting_moves_neither_the_thing_nor_its_owner(self, studio):
        code = _order(_client(studio["member"]), studio["cake"], _today() + timedelta(days=5))
        code = code.data["booking_code"]

        _client(studio["owner"]).post(ACCEPT_URL.format(code))

        studio["cake"].refresh_from_db()
        assert studio["cake"].status == Thing.Status.ACTIVE
        assert studio["cake"].owner_id == studio["owner"].code
        assert not ThingTransfer.objects.exists()
        assert not studio["cake"].deal.exists()

    def test_the_decision_tells_the_requester_the_day(self, studio):
        day = _today() + timedelta(days=5)
        code = _order(_client(studio["member"]), studio["cake"], day, 3).data["booking_code"]
        mail.outbox.clear()

        _client(studio["owner"]).post(ACCEPT_URL.format(code))

        (decision,) = [m for m in mail.outbox if m.to == [studio["member"].email]]
        assert f"order request for '3 × Tarta de queso' for {day:%d/%m/%Y}" in decision.body

    def test_an_order_can_be_decided_on_its_own_day(self, studio):
        booking = _booking(
            studio["cake"], studio["member"], _today(), status=BookingPeriod.Status.PENDING
        )

        response = _client(studio["owner"]).post(ACCEPT_URL.format(booking.code))

        assert response.status_code == 200, response.data
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.ACCEPTED

    def test_but_not_once_its_day_is_over(self, studio):
        booking = _booking(
            studio["cake"],
            studio["member"],
            _today() - timedelta(days=1),
            status=BookingPeriod.Status.PENDING,
        )

        response = _client(studio["owner"]).post(ACCEPT_URL.format(booking.code))

        assert response.status_code == 400
        assert response.data["code"] == "booking_not_pending"
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.PENDING

    def test_with_no_notice_an_order_for_today_is_placed_and_accepted(self, studio):
        studio["cake"].order_notice_days = 0
        studio["cake"].save()
        placed = _order(_client(studio["member"]), studio["cake"], _today())
        assert placed.status_code == 201, placed.data

        response = _client(studio["owner"]).post(ACCEPT_URL.format(placed.data["booking_code"]))

        assert response.status_code == 200, response.data
        assert BookingPeriod.objects.get(code=placed.data["booking_code"]).status == "ACCEPTED"


class TestAnUnansweredOrderLapses:
    def _pending(self, studio, day, hours_ago):
        booking = _booking(studio["cake"], studio["member"], day, status="PENDING")
        BookingPeriod.objects.filter(code=booking.code).update(
            created=timezone.now() - timedelta(hours=hours_ago)
        )
        return booking

    def test_after_the_expiry_hours(self, studio, settings):
        settings.BOOKING_EXPIRY_HOURS = 72
        old = self._pending(studio, _today() + timedelta(days=30), hours_ago=73)

        BookingPeriod.expire_old_pending()

        old.refresh_from_db()
        assert old.status == BookingPeriod.Status.EXPIRED

    def test_once_its_day_is_over_even_if_it_is_recent(self, studio, settings):
        settings.BOOKING_EXPIRY_HOURS = 72
        yesterday = self._pending(studio, _today() - timedelta(days=1), hours_ago=1)

        BookingPeriod.expire_old_pending()

        yesterday.refresh_from_db()
        assert yesterday.status == BookingPeriod.Status.EXPIRED

    def test_not_during_its_day(self, studio, settings):
        settings.BOOKING_EXPIRY_HOURS = 72
        today = self._pending(studio, _today(), hours_ago=1)

        BookingPeriod.expire_old_pending()

        today.refresh_from_db()
        assert today.status == BookingPeriod.Status.PENDING

    def test_not_before_either(self, studio, settings):
        settings.BOOKING_EXPIRY_HOURS = 72
        waiting = self._pending(studio, _today() + timedelta(days=1), hours_ago=71)

        BookingPeriod.expire_old_pending()

        waiting.refresh_from_db()
        assert waiting.status == BookingPeriod.Status.PENDING


class TestCancellingAnAcceptedOrder:
    def test_the_requester_cancels_and_the_team_is_told(self, studio):
        booking = _booking(
            studio["cake"], studio["member"], _today() + timedelta(days=3), quantity=2
        )

        response = _client(studio["member"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 200, response.data
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.CANCELLED
        notice = InAppNotification.objects.get(type=InAppNotification.Type.ORDER_CANCELLED)
        assert notice.user_id == studio["owner"].code
        assert notice.payload["cancelled_by_team"] is False
        assert notice.payload["other_name"] == studio["member"].name
        assert notice.payload["quantity"] == 2
        assert notice.payload["collection_code"] == "STUD01"
        (email,) = mail.outbox
        assert email.to == [studio["owner"].email]
        assert "has cancelled an order of '2 × Tarta de queso'" in email.body

    def test_the_team_cancels_and_the_requester_is_told(self, studio):
        booking = _booking(studio["cake"], studio["member"], _today() + timedelta(days=3))

        response = _client(studio["owner"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 200, response.data
        notice = InAppNotification.objects.get(type=InAppNotification.Type.ORDER_CANCELLED)
        assert notice.user_id == studio["member"].code
        assert notice.payload["cancelled_by_team"] is True
        assert "quantity" not in notice.payload
        (email,) = mail.outbox
        assert email.to == [studio["member"].email]
        assert f"{studio['owner'].name} has cancelled your order" in email.body

    def test_a_co_curator_who_cancels_tells_the_requester_and_the_rest_of_the_team(self, studio):
        studio["collection"].co_owners.add(studio["lili"])
        booking = _booking(studio["cake"], studio["member"], _today() + timedelta(days=3))

        _client(studio["lili"]).post(CANCEL_URL.format(booking.code))

        told = set(
            InAppNotification.objects.filter(
                type=InAppNotification.Type.ORDER_CANCELLED
            ).values_list("user_id", flat=True)
        )
        assert told == {studio["member"].code, studio["owner"].code}

    def test_the_requester_who_cancels_tells_every_manager(self, studio):
        studio["collection"].co_owners.add(studio["lili"])
        booking = _booking(studio["cake"], studio["member"], _today() + timedelta(days=3))

        _client(studio["member"]).post(CANCEL_URL.format(booking.code))

        told = set(
            InAppNotification.objects.filter(
                type=InAppNotification.Type.ORDER_CANCELLED
            ).values_list("user_id", flat=True)
        )
        assert told == {studio["owner"].code, studio["lili"].code}

    def test_one_cancelled_meanwhile_is_no_longer_active(self, studio):
        booking = _booking(studio["cake"], studio["member"], _today() + timedelta(days=3))
        BookingPeriod.objects.filter(code=booking.code).update(status="CANCELLED")

        with pytest.raises(BookingRequestError) as refused:
            cancel_order(booking, studio["owner"])

        assert (refused.value.status_code, refused.value.code) == (400, "order_inactive")
        assert not InAppNotification.objects.filter(type="ORDER_CANCELLED").exists()

    @pytest.mark.parametrize("days_from_today", [0, -1])
    def test_not_on_its_day_nor_after(self, studio, days_from_today):
        day = _today() + timedelta(days=days_from_today)
        booking = _booking(studio["cake"], studio["member"], day)

        response = _client(studio["member"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 400
        assert response.data["code"] == "order_day_reached"
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.ACCEPTED

    def test_another_member_cannot(self, studio):
        booking = _booking(studio["cake"], studio["member"], _today() + timedelta(days=3))

        response = _client(studio["lili"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 403
        assert response.data["code"] == "order_cancel_forbidden"
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.ACCEPTED

    def test_a_pending_order_is_still_the_requesters_alone_to_cancel(self, studio):
        booking = _booking(
            studio["cake"], studio["member"], _today() + timedelta(days=3), status="PENDING"
        )

        by_owner = _client(studio["owner"]).post(CANCEL_URL.format(booking.code))
        by_member = _client(studio["member"]).post(CANCEL_URL.format(booking.code))

        assert by_owner.status_code == 403
        assert by_member.status_code == 200
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.CANCELLED


class TestTheOrderRulesBelongToOrders:
    def test_a_studio_thing_takes_its_notice_and_maximum(self, studio):
        response = _client(studio["owner"]).post(
            "/api/v1/things/",
            {
                "headline": "Galletas",
                "thumbnail": "img/x",
                "collection_code": studio["collection"].code,
                "order_notice_days": 1,
                "order_max_quantity": 24,
            },
            format="json",
        )

        assert response.status_code == 201, response.data
        thing = Thing.objects.get(headline="Galletas")
        assert thing.type == Thing.Type.ORDER_THING
        assert (thing.order_notice_days, thing.order_max_quantity) == (1, 24)

    @pytest.mark.parametrize(
        "field,value",
        [("order_notice_days", 366), ("order_max_quantity", 100), ("order_max_quantity", 0)],
    )
    def test_out_of_range_values_are_refused(self, studio, field, value):
        response = _client(studio["owner"]).post(
            "/api/v1/things/",
            {
                "headline": "Galletas",
                "thumbnail": "img/x",
                "collection_code": studio["collection"].code,
                field: value,
            },
            format="json",
        )

        assert response.status_code == 400
        assert field in response.data

    def test_a_stall_thing_cannot_carry_them(self, user, collection):
        response = _client(user).post(
            "/api/v1/things/",
            {
                "headline": "Silla",
                "thumbnail": "img/x",
                "collection_code": collection.code,
                "order_max_quantity": 3,
            },
            format="json",
        )

        assert response.status_code == 400
        assert "order_max_quantity" in response.data
        assert not Thing.objects.filter(headline="Silla").exists()

    def test_nor_be_given_them_by_an_edit(self, user, thing):
        response = _client(user).patch(
            f"/api/v1/things/{thing.code}/", {"order_notice_days": 3}, format="json"
        )

        assert response.status_code == 400
        assert "order_notice_days" in response.data

    def test_a_thing_that_stops_being_made_to_order_goes_back_to_the_defaults(self, user):
        loose = Thing.objects.create(
            type=Thing.Type.ORDER_THING,
            owner=user,
            headline="Tarta suelta",
            order_notice_days=10,
            order_max_quantity=8,
        )

        response = _client(user).patch(
            f"/api/v1/things/{loose.code}/", {"type": "GIFT_THING"}, format="json"
        )

        assert response.status_code == 200, response.data
        loose.refresh_from_db()
        assert (loose.order_notice_days, loose.order_max_quantity) == (1, 1)

    def test_the_thing_says_its_rules(self, studio):
        response = _client(studio["member"]).get(f"/api/v1/things/{studio['cake'].code}/")

        assert response.data["order_notice_days"] == 2
        assert response.data["order_max_quantity"] == 4


class TestWhatOthersSeeOfOrders:
    def test_a_card_in_the_studio_carries_the_things_notice_and_maximum(self, studio):
        data = _client(studio["member"]).get(f"/api/v1/collections/{studio['collection'].code}/")

        (card,) = data.data["things"]
        assert (card["order_notice_days"], card["order_max_quantity"]) == (2, 4)

    def test_the_calendar_of_a_thing_made_to_order_shows_only_its_pause(self, studio):
        pause = _today() + timedelta(days=20)
        studio["cake"].paused_from = pause
        studio["cake"].paused_until = pause
        studio["cake"].save()
        _booking(studio["cake"], studio["lili"], _today() + timedelta(days=5))

        response = _client(studio["member"]).get(f"/api/v1/things/{studio['cake'].code}/calendar/")

        assert response.status_code == 200
        assert [(p["start_date"], p["end_date"]) for p in response.data] == [
            (pause.isoformat(), (pause + timedelta(days=1)).isoformat())
        ]

    def test_the_teams_calendar_file_has_each_accepted_order_on_its_day(self, studio):
        day = _today() + timedelta(days=5)
        accepted = _booking(studio["cake"], studio["member"], day, quantity=3)
        _booking(studio["cake"], studio["lili"], day, status="PENDING")

        ics, count, _ = build_calendar_export(studio["collection"], user=studio["owner"])

        text = ics.decode()
        assert count == 1
        assert f"UID:{accepted.code}@oiueei" in text
        assert "SUMMARY:3 × Tarta de queso · Test User 2" in text
        assert f"DTSTART;VALUE=DATE:{day:%Y%m%d}" in text
        assert f"DTEND;VALUE=DATE:{day + timedelta(days=1):%Y%m%d}" in text

    def test_orders_are_not_synced_to_google(self, studio):
        _booking(studio["cake"], studio["member"], _today() + timedelta(days=5))

        class Link:
            collection = studio["collection"]
            user = studio["owner"]

        assert _desired_events(Link()) == {}

    def test_the_requester_and_the_team_see_how_many_the_day_and_the_note(self, studio):
        day = _today() + timedelta(days=5)
        _order(_client(studio["member"]), studio["cake"], day, 3, "Sin azúcar")
        expected = {
            "thing_type": "ORDER_THING",
            "quantity": 3,
            "start_date": day.isoformat(),
            "project_note": "Sin azúcar",
        }

        mine = _client(studio["member"]).get("/api/v1/my-bookings/").data["results"]
        theirs = _client(studio["owner"]).get("/api/v1/owner-bookings/").data["results"]

        for rows in (mine, theirs):
            (row,) = rows
            assert {key: row[key] for key in expected} == expected
