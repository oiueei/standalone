"""SWAP — accepting a swap changes the hands.

The thing asked for goes to the asker and the things offered to its owner, each with a
transfer for good, each hidden for its new owner, who is asked whether to put it back.
Every other open negotiation over any of them closes, and its other side is told. A
thing that is no longer there to swap closes its negotiations instead.
"""

import pytest
from django.core import mail
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import RSVP, BookingPeriod, Collection, SwapRequest, Thing, ThingTransfer, User
from core.models.notification import InAppNotification
from core.services import swap_service

pytestmark = pytest.mark.django_db


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def swap(user, user2):
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    lolo = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
    collection = Collection.objects.create(
        code="SWAP01",
        owner=user,
        headline="Swap",
        kind=Collection.Kind.SWAP,
        mode=Collection.Mode.COMMUNITY,
        allowed_thing_types=["SWAP_THING"],
    )
    collection.invites.add(user2, lili, lolo)

    def thing(code, owner, headline):
        made = Thing.objects.create(code=code, type="SWAP_THING", owner=owner, headline=headline)
        collection.things.add(made)
        return made

    thing("BIKE01", user2, "Bike")
    thing("HELM01", lili, "Helmet")
    thing("LAMP01", lili, "Lamp")
    thing("VASE01", lolo, "Vase")
    return {"owner": user2, "asker": lili, "lolo": lolo, "collection": collection}


def _negotiate(swap, offered=("HELM01", "LAMP01")):
    """Lili asks for Lele's bike; Lele proposes ``offered``; it is Lili's turn."""
    code = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json").data["code"]
    _client(swap["owner"]).post(
        f"/api/v1/swaps/{code}/offer/", {"things": list(offered)}, format="json"
    )
    return code


def _accept(swap, code):
    return _client(swap["asker"]).post(f"/api/v1/swaps/{code}/accept/")


class TestTheHandsChange:
    def test_each_thing_goes_to_the_other_side_for_good_and_hidden(self, swap):
        code = _negotiate(swap)

        response = _accept(swap, code)

        assert response.data["status"] == "AGREED"
        owners = dict(Thing.objects.values_list("code", "owner_id"))
        assert (owners["BIKE01"], owners["HELM01"], owners["LAMP01"]) == (
            "LILI01",
            "TEST02",
            "TEST02",
        )
        assert set(
            Thing.objects.filter(code__in=["BIKE01", "HELM01", "LAMP01"]).values_list(
                "status", flat=True
            )
        ) == {"INACTIVE"}
        moves = set(
            ThingTransfer.objects.values_list(
                "thing_id", "from_user_id", "to_user_id", "returned_date"
            )
        )
        assert moves == {
            ("BIKE01", "TEST02", "LILI01", None),
            ("HELM01", "LILI01", "TEST02", None),
            ("LAMP01", "LILI01", "TEST02", None),
        }
        assert Thing.objects.get(code="VASE01").owner_id == "LOLO01"

    def test_each_new_owner_is_asked_whether_to_put_it_back(self, swap):
        code = _negotiate(swap)
        mail.outbox.clear()

        _accept(swap, code)

        yours = InAppNotification.objects.filter(type="SWAP_YOURS")
        assert sorted(yours.values_list("user_id", "payload__thing_code")) == [
            ("LILI01", "BIKE01"),
            ("TEST02", "HELM01"),
            ("TEST02", "LAMP01"),
        ]
        to_lili = [
            m for m in mail.outbox if m.to == [swap["asker"].email] and "is yours now" in m.subject
        ]
        assert len(to_lili) == 1 and "'Bike' is yours now" in to_lili[0].body
        assert RSVP.objects.filter(action="SWAP_REPUBLISH", user_code="LILI01").count() == 1

    def test_every_other_open_negotiation_over_these_things_closes_and_its_other_side_hears(
        self, swap
    ):
        lolo_wants_bike = (
            _client(swap["lolo"]).post("/api/v1/things/BIKE01/swap/", format="json").data["code"]
        )
        lili_wants_vase = (
            _client(swap["asker"]).post("/api/v1/things/VASE01/swap/", format="json").data["code"]
        )
        _client(swap["lolo"]).post(
            f"/api/v1/swaps/{lili_wants_vase}/offer/", {"things": ["HELM01"]}, format="json"
        )
        code = _negotiate(swap)

        _accept(swap, code)

        statuses = dict(SwapRequest.objects.values_list("code", "status"))
        assert statuses[lolo_wants_bike] == statuses[lili_wants_vase] == "CLOSED"
        told = sorted(
            InAppNotification.objects.filter(type="SWAP_CLOSED").values_list(
                "user_id", "payload__swap_code"
            )
        )
        # Lolo is the other side of both; Lili and Lele were in the swap that closed them.
        assert told == sorted([("LOLO01", lolo_wants_bike), ("LOLO01", lili_wants_vase)])

    def test_a_thing_hidden_in_the_meantime_closes_it_and_nothing_moves(self, swap):
        code = _negotiate(swap)
        Thing.objects.filter(code="LAMP01").update(status="INACTIVE")

        response = _accept(swap, code)

        assert response.status_code == 200
        assert response.data["status"] == "CLOSED"
        last = SwapRequest.objects.get(code=code).history[-1]
        assert (last["by"], last["move"]) == ("REQUESTER", "accept")
        assert Thing.objects.get(code="BIKE01").owner_id == "TEST02"
        assert not ThingTransfer.objects.exists()
        told = set(
            InAppNotification.objects.filter(type="SWAP_CLOSED").values_list("user_id", flat=True)
        )
        assert told == {"TEST02", "LILI01"}

    def test_nor_if_one_changed_owner(self, swap):
        code = _negotiate(swap)
        Thing.objects.filter(code="HELM01").update(owner=swap["lolo"])

        assert _accept(swap, code).data["status"] == "CLOSED"
        assert Thing.objects.get(code="BIKE01").owner_id == "TEST02"


class TestLeavingMidSwap:
    def test_when_the_owner_leaves_the_asker_is_told_and_not_the_owner(self, swap):
        code = _negotiate(swap)

        closed = swap_service.close_negotiations_with(swap["owner"])

        assert [s.code for s in closed] == [code]
        assert SwapRequest.objects.get(code=code).status == "CLOSED"
        notices = InAppNotification.objects.filter(type="SWAP_CLOSED")
        assert list(notices.values_list("user_id", flat=True)) == ["LILI01"]
        assert "swap_code" not in notices.get().payload


class TestPuttingItBack:
    def test_one_press_puts_it_back_in_the_swap(self, swap):
        _accept(swap, _negotiate(swap))

        response = _client(swap["asker"]).post("/api/v1/things/BIKE01/put-back/")

        assert response.status_code == 200, response.data
        assert Thing.objects.get(code="BIKE01").status == "ACTIVE"
        assert not InAppNotification.objects.filter(type="SWAP_YOURS", user="LILI01").exists()

    def test_only_by_its_owner(self, swap):
        _accept(swap, _negotiate(swap))

        response = _client(swap["owner"]).post("/api/v1/things/BIKE01/put-back/")

        assert response.status_code == 403
        assert response.data["code"] == "not_allowed"
        assert Thing.objects.get(code="BIKE01").status == "INACTIVE"

    def test_putting_one_back_leaves_the_others_and_the_story_of_the_swap(self, swap):
        """Lele gets the helmet and the lamp; putting the helmet back takes away only the
        helmet's notice and link. The lamp's stay, and so does the notice of the swap."""
        _accept(swap, _negotiate(swap))

        response = _client(swap["owner"]).post("/api/v1/things/HELM01/put-back/")

        assert response.status_code == 200, response.data
        yours = InAppNotification.objects.filter(type="SWAP_YOURS", user="TEST02")
        assert list(yours.values_list("payload__thing_code", flat=True)) == ["LAMP01"]
        links = RSVP.objects.filter(action="SWAP_REPUBLISH", user_code="TEST02")
        assert list(links.values_list("target_code", flat=True)) == ["LAMP01"]
        assert InAppNotification.objects.filter(
            type="SWAP_MOVE", user="TEST02", payload__move="accept"
        ).exists()

    def test_putting_back_the_thing_asked_for_keeps_the_notice_of_the_agreement(self, swap):
        # The agreement's notice is about the bike too (its ``thing_code``), and it stays.
        _accept(swap, _negotiate(swap))

        _client(swap["asker"]).post("/api/v1/things/BIKE01/put-back/")

        notices = InAppNotification.objects.filter(user="LILI01", payload__thing_code="BIKE01")
        assert sorted(notices.values_list("type", "payload__move")) == [
            ("SWAP_MOVE", "accept"),
            ("SWAP_MOVE", "offer"),
        ]
        assert not RSVP.objects.filter(action="SWAP_REPUBLISH", target_code="BIKE01").exists()

    def test_the_notice_says_which_thing_and_in_which_swap(self, swap):
        _accept(swap, _negotiate(swap))

        notice = InAppNotification.objects.get(type="SWAP_YOURS", user="LILI01")

        assert notice.payload == {
            "thing_headline": "Bike",
            "thing_code": "BIKE01",
            "collection_code": "SWAP01",
            "collection_kind": "SWAP",
        }

    def test_the_email_carries_the_link_that_puts_it_back(self, swap):
        code = _negotiate(swap)
        mail.outbox.clear()

        _accept(swap, code)

        link = RSVP.objects.get(action="SWAP_REPUBLISH", user_code="LILI01").action_link()
        (to_lili,) = [
            m for m in mail.outbox if m.to == [swap["asker"].email] and "is yours now" in m.subject
        ]
        assert link in to_lili.body

    def test_the_email_speaks_the_language_of_the_swap(self, swap):
        swap["collection"].language = "ca"
        swap["collection"].save(update_fields=["language"])
        code = _negotiate(swap)
        mail.outbox.clear()

        _accept(swap, code)

        subjects = [m.subject for m in mail.outbox if m.to == [swap["asker"].email]]
        assert "'Bike' ja és teva" in subjects

    def test_the_emails_link_puts_it_back_on_a_post_and_not_on_a_get(self, swap):
        _accept(swap, _negotiate(swap))
        token = RSVP.objects.get(action="SWAP_REPUBLISH", user_code="LILI01").token

        preview = APIClient().get(f"/api/v1/auth/verify/{token}/")
        assert preview.data["requires_confirmation"] is True
        assert Thing.objects.get(code="BIKE01").status == "INACTIVE"

        APIClient().post(f"/api/v1/auth/verify/{token}/")
        assert Thing.objects.get(code="BIKE01").status == "ACTIVE"

    def test_a_thing_of_another_kind_is_not_put_back(self, swap, user, user2):
        """A gift taken by a request that waits stays taken: the swap's door does not
        make any other thing ACTIVE again."""
        gift = Thing.objects.create(
            code="GIFT01", type="GIFT_THING", owner=user, headline="Lamp", status="TAKEN"
        )
        waiting = BookingPeriod.objects.create(
            thing_code=gift,
            thing_type=gift.type,
            requester_code=user2,
            requester_email=user2.email,
            owner_code=user,
        )

        response = _client(user).post("/api/v1/things/GIFT01/put-back/")

        assert response.status_code == 400
        assert response.data["code"] == "swap_not_a_swap"
        assert Thing.objects.get(code="GIFT01").status == "TAKEN"
        assert BookingPeriod.objects.get(code=waiting.code).status == "PENDING"

    def test_nor_a_swap_thing_that_is_neither_hidden_nor_active(self, swap):
        Thing.objects.filter(code="BIKE01").update(status="TAKEN")

        response = _client(swap["owner"]).post("/api/v1/things/BIKE01/put-back/")

        assert response.status_code == 400
        assert response.data["code"] == "thing_not_inactive"
        assert Thing.objects.get(code="BIKE01").status == "TAKEN"


class TestAThingThatIsNoLongerThere:
    def test_hiding_it_closes_its_negotiations_and_tells_the_other_side(self, swap):
        code = _negotiate(swap)

        mail.outbox.clear()

        _client(swap["owner"]).post("/api/v1/things/BIKE01/hide/")

        assert SwapRequest.objects.get(code=code).status == "CLOSED"
        told = list(
            InAppNotification.objects.filter(type="SWAP_CLOSED").values_list("user_id", flat=True)
        )
        assert told == ["LILI01"]
        assert InAppNotification.objects.get(type="SWAP_CLOSED").payload == {
            "thing_headline": "Bike",
            "thing_code": "BIKE01",
            "swap_code": code,
            "collection_code": "SWAP01",
        }
        (closed,) = [m for m in mail.outbox if m.to == [swap["asker"].email]]
        assert closed.subject == "The swap for 'Bike' is closed"

    def test_hiding_one_on_the_table_does_too(self, swap):
        code = _negotiate(swap)

        _client(swap["asker"]).post("/api/v1/things/LAMP01/hide/")

        assert SwapRequest.objects.get(code=code).status == "CLOSED"
        assert list(
            InAppNotification.objects.filter(type="SWAP_CLOSED").values_list("user_id", flat=True)
        ) == ["TEST02"]

    def test_deleting_it_tells_the_other_side(self, swap):
        _negotiate(swap)
        mail.outbox.clear()

        _client(swap["owner"]).delete("/api/v1/things/BIKE01/")

        assert InAppNotification.objects.filter(type="SWAP_CLOSED", user="LILI01").exists()
        assert any("is closed" in m.subject for m in mail.outbox if m.to == [swap["asker"].email])


def _three_asks(swap):
    """Lili asks for three of Lele's things. The codes of the three negotiations, in the
    order they are locked."""
    for code, headline in (("SAW001", "Saw"), ("TENT01", "Tent")):
        thing = Thing.objects.create(
            code=code, type="SWAP_THING", owner=swap["owner"], headline=headline
        )
        swap["collection"].things.add(thing)
    for code in ("BIKE01", "SAW001", "TENT01"):
        _client(swap["asker"]).post(f"/api/v1/things/{code}/swap/", format="json")
    return sorted(SwapRequest.objects.values_list("code", flat=True))


class TestOneSettledWhileTheRestAreBeingClosed:
    """A move can settle a negotiation between the moment it is listed to be closed and
    the moment its row is locked. It is left as that move made it, and the ones after it
    are still closed."""

    @pytest.mark.parametrize(
        "close",
        [
            lambda swap: swap_service.close_negotiations_of(["BIKE01", "SAW001", "TENT01"]),
            lambda swap: swap_service.close_negotiations_with(swap["owner"]),
        ],
        ids=["their_things_are_hidden", "an_account_leaves"],
    )
    def test_the_others_are_still_closed(self, swap, monkeypatch, close):
        first, meanwhile, last = _three_asks(swap)
        original = SwapRequest.save

        def save(negotiation, *args, **kwargs):
            original(negotiation, *args, **kwargs)
            if negotiation.code == first:
                SwapRequest.objects.filter(code=meanwhile).update(status="REJECTED")

        monkeypatch.setattr(SwapRequest, "save", save)

        closed = close(swap)

        assert sorted(s.code for s in closed) == [first, last]
        assert dict(SwapRequest.objects.values_list("code", "status")) == {
            first: "CLOSED",
            meanwhile: "REJECTED",
            last: "CLOSED",
        }


class TestTheBodyOfARefusal:
    """Every door of a swap answers a refusal the same way: the sentence, the code the
    app says it by, and the status that goes with it."""

    def _ask_for_own_thing(self, swap):
        return _client(swap["owner"]).post("/api/v1/things/BIKE01/swap/", format="json")

    def _move_out_of_turn(self, swap):
        code = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json").data
        return _client(swap["asker"]).post(
            f"/api/v1/swaps/{code['code']}/offer/", {"things": ["HELM01"]}, format="json"
        )

    def _put_back_someone_elses(self, swap):
        _accept(swap, _negotiate(swap))
        return _client(swap["owner"]).post("/api/v1/things/BIKE01/put-back/")

    def _put_back_by_a_link_no_longer_theirs(self, swap):
        _accept(swap, _negotiate(swap))
        token = RSVP.objects.get(action="SWAP_REPUBLISH", user_code="LILI01").token
        Thing.objects.filter(code="BIKE01").update(owner=swap["lolo"])
        return APIClient().post(f"/api/v1/auth/verify/{token}/")

    @pytest.mark.parametrize(
        "door, status, code",
        [
            ("_ask_for_own_thing", 400, "cannot_request_own_thing"),
            ("_move_out_of_turn", 409, "swap_not_your_turn"),
            ("_put_back_someone_elses", 403, "not_allowed"),
            ("_put_back_by_a_link_no_longer_theirs", 403, "not_allowed"),
        ],
    )
    def test_carries_its_sentence_and_its_code(self, swap, door, status, code):
        response = getattr(self, door)(swap)

        assert response.status_code == status
        assert set(response.data) == {"error", "code"}
        assert response.data["code"] == code
        assert isinstance(response.data["error"], str) and response.data["error"]


def test_reactivating_it_from_its_page_also_puts_it_back(swap):
    _accept(swap, _negotiate(swap))

    response = _client(swap["asker"]).post("/api/v1/things/BIKE01/activate/")

    assert response.status_code == 200, response.data
    assert not InAppNotification.objects.filter(type="SWAP_YOURS", user="LILI01").exists()
