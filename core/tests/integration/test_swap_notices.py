"""SWAP — who hears each move, and a negotiation nobody moves.

One email and one notice per move, to whoever it concerns now. With no move in seven
days a negotiation lapses and both sides hear; the day before, whoever's turn it is is
reminded, once a turn.
"""

from datetime import timedelta

import pytest
import time_machine
from django.core import mail
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, SwapRequest, Thing, User
from core.models.notification import InAppNotification

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel("2027-01-06 12:00:00+00:00", tick=False) as traveller:
        yield traveller


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def swap(user, user2):
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    collection = Collection.objects.create(
        code="SWAP01",
        owner=user,
        headline="Swap",
        kind=Collection.Kind.SWAP,
        mode=Collection.Mode.COMMUNITY,
        allowed_thing_types=["SWAP_THING"],
    )
    collection.invites.add(user2, lili)
    for code, owner, headline in [("BIKE01", user2, "Bike"), ("HELM01", lili, "Helmet")]:
        collection.things.add(
            Thing.objects.create(code=code, type="SWAP_THING", owner=owner, headline=headline)
        )
    return {"owner": user2, "asker": lili}


def _ask(swap):
    return _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json").data["code"]


def _told():
    """Who got an email this move, and who a SWAP_MOVE notice, and of which move."""
    emails = sorted(m.to[0] for m in mail.outbox)
    notices = sorted(
        InAppNotification.objects.filter(type="SWAP_MOVE").values_list("user_id", "payload__move")
    )
    return emails, notices


class TestOneMessagePerMove:
    def test_asking_reaches_the_owner(self, swap):
        mail.outbox.clear()

        _ask(swap)

        assert _told() == (["lolo2@your-domain.test"], [("TEST02", "ask")])
        assert "Lili would like your 'Bike'" in mail.outbox[0].subject

    def test_an_offer_reaches_the_other_side_with_what_is_on_the_table(self, swap):
        code = _ask(swap)
        mail.outbox.clear()
        InAppNotification.objects.all().delete()

        _client(swap["owner"]).post(
            f"/api/v1/swaps/{code}/offer/", {"things": ["HELM01"]}, format="json"
        )

        assert _told() == (["lili@your-domain.test"], [("LILI01", "offer")])
        assert "Helmet" in mail.outbox[0].body
        assert f"/swaps/{code}" in mail.outbox[0].body

    def test_an_agreement_reaches_both_saying_what_each_receives(self, swap):
        code = _ask(swap)
        _client(swap["owner"]).post(
            f"/api/v1/swaps/{code}/offer/", {"things": ["HELM01"]}, format="json"
        )
        mail.outbox.clear()
        InAppNotification.objects.filter(type="SWAP_MOVE").delete()

        _client(swap["asker"]).post(f"/api/v1/swaps/{code}/accept/")

        agreed = {m.to[0]: m.body for m in mail.outbox if "Done!" in m.subject}
        assert "You give 'Bike' to Lili and get:" in agreed["lolo2@your-domain.test"]
        assert "You get 'Bike' from Test User 2 and give:" in agreed["lili@your-domain.test"]
        assert _told()[1] == [("LILI01", "accept"), ("TEST02", "accept")]

    @pytest.mark.parametrize(
        "mover,move,told",
        [("owner", "reject", "LILI01"), ("asker", "withdraw", "TEST02")],
    )
    def test_an_ending_reaches_the_other_side(self, swap, mover, move, told):
        code = _ask(swap)
        mail.outbox.clear()
        InAppNotification.objects.all().delete()

        _client(swap[mover]).post(f"/api/v1/swaps/{code}/{move}/")

        assert _told()[1] == [(told, move)]
        assert len(mail.outbox) == 1


class TestANegotiationNobodyMoves:
    def test_it_lapses_after_seven_days_and_both_hear(self, swap, frozen):
        code = _ask(swap)
        mail.outbox.clear()
        InAppNotification.objects.all().delete()
        frozen.move_to(timezone.now() + timedelta(days=7))

        call_command("expire_bookings", verbosity=0)

        assert SwapRequest.objects.get(code=code).status == "EXPIRED"
        assert _told() == (
            ["lili@your-domain.test", "lolo2@your-domain.test"],
            [("LILI01", "expire"), ("TEST02", "expire")],
        )

    def test_not_after_six(self, swap, frozen):
        code = _ask(swap)
        frozen.move_to(timezone.now() + timedelta(days=6, hours=23))

        call_command("expire_bookings", verbosity=0)

        assert SwapRequest.objects.get(code=code).status == "OPEN"

    def test_the_day_before_whoever_has_the_turn_is_reminded_once(self, swap, frozen):
        _ask(swap)
        InAppNotification.objects.all().delete()
        mail.outbox.clear()
        frozen.move_to(timezone.now() + timedelta(days=6))

        call_command("send_reminders", verbosity=0)
        call_command("send_reminders", verbosity=0)

        assert _told() == (["lolo2@your-domain.test"], [("TEST02", "remind")])

    def test_not_before_the_day_before(self, swap, frozen):
        _ask(swap)
        InAppNotification.objects.all().delete()
        frozen.move_to(timezone.now() + timedelta(days=5, hours=23))

        call_command("send_reminders", verbosity=0)

        assert not InAppNotification.objects.filter(type="SWAP_MOVE").exists()

    def test_a_move_starts_the_week_again_and_the_next_turn_is_reminded_too(self, swap, frozen):
        code = _ask(swap)
        frozen.move_to(timezone.now() + timedelta(days=6))
        call_command("send_reminders", verbosity=0)
        _client(swap["owner"]).post(
            f"/api/v1/swaps/{code}/offer/", {"things": ["HELM01"]}, format="json"
        )
        InAppNotification.objects.all().delete()
        frozen.move_to(timezone.now() + timedelta(days=6))

        call_command("expire_bookings", verbosity=0)
        call_command("send_reminders", verbosity=0)

        assert SwapRequest.objects.get(code=code).status == "OPEN"
        assert list(
            InAppNotification.objects.filter(type="SWAP_MOVE").values_list(
                "user_id", "payload__move"
            )
        ) == [("LILI01", "remind")]
