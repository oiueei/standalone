"""SWAP — negotiating a thing in a swap collection.

A member asks for another member's thing; its owner proposes one to three of the
asker's own things; each side in turn accepts, rejects or counters, with no limit of
rounds; the asker may withdraw at any time. Every move checks the turn under the
negotiation's lock, and only the two sides ever see a negotiation.
"""

import pytest
import time_machine
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, SwapRequest, Thing, User
from core.services import swap_service

pytestmark = pytest.mark.django_db


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def swap(user, user2):
    """Lala (``user``) founds the swap; Lele (``user2``) owns a bike; Lili owns a
    helmet, a lamp, a book and a kettle, and a hidden radio."""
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

    def thing(code, owner, headline, status="ACTIVE"):
        made = Thing.objects.create(
            code=code, type="SWAP_THING", owner=owner, headline=headline, status=status
        )
        collection.things.add(made)
        return made

    return {
        "collection": collection,
        "bike": thing("BIKE01", user2, "Bike"),
        "helmet": thing("HELM01", lili, "Helmet"),
        "lamp": thing("LAMP01", lili, "Lamp"),
        "book": thing("BOOK01", lili, "Book"),
        "kettle": thing("KETL01", lili, "Kettle"),
        "radio": thing("RADI01", lili, "Radio", status="INACTIVE"),
        "founder": user,
        "owner": user2,
        "asker": lili,
    }


def _ask(swap):
    response = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json")
    assert response.status_code == 201, response.data
    return response.data


def _move(user, code, move, things=None):
    body = {"things": things} if things is not None else {}
    return _client(user).post(f"/api/v1/swaps/{code}/{move}/", body, format="json")


class TestAsking:
    def test_a_member_asks_and_it_is_the_owners_turn(self, swap):
        data = _ask(swap)

        assert (data["status"], data["turn"], data["my_side"], data["my_turn"]) == (
            "OPEN",
            "OWNER",
            "REQUESTER",
            False,
        )
        assert [(entry["by"], entry["move"]) for entry in data["history"]] == [("REQUESTER", "ask")]
        assert [t["code"] for t in data["requester_things"]] == [
            "HELM01",
            "LAMP01",
            "BOOK01",
            "KETL01",
        ]

    def test_a_note_sent_along_is_neither_kept_nor_served(self, swap):
        response = _client(swap["asker"]).post(
            "/api/v1/things/BIKE01/swap/", {"note": "Mine's broken"}, format="json"
        )

        assert response.status_code == 201, response.data
        assert "note" not in response.data
        detail = _client(swap["owner"]).get(f"/api/v1/swaps/{response.data['code']}/")
        assert "note" not in detail.data
        assert "Mine's broken" not in str(detail.data)

    def test_things_put_in_at_the_same_moment_are_listed_by_code(self, swap):
        lolo = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
        swap["collection"].invites.add(lolo)
        with time_machine.travel("2027-01-06 12:00:00+00:00", tick=False):
            for code in ("VASE03", "VASE01", "VASE02"):
                swap["collection"].things.add(
                    Thing.objects.create(
                        code=code, type="SWAP_THING", owner=lolo, headline=code.title()
                    )
                )

        response = _client(lolo).post("/api/v1/things/BIKE01/swap/", format="json")

        assert [t["code"] for t in response.data["requester_things"]] == [
            "VASE01",
            "VASE02",
            "VASE03",
        ]

    def test_not_without_something_of_theirs_on_offer(self, swap):
        for code in ("HELM01", "LAMP01", "BOOK01", "KETL01"):
            Thing.objects.filter(code=code).update(status="INACTIVE")

        response = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 400
        assert response.data["code"] == "swap_nothing_to_offer"

    def test_not_twice_while_one_is_open(self, swap):
        _ask(swap)

        response = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 409
        assert response.data["code"] == "swap_already_open"

    def test_whoever_runs_the_swap_may_ask_too(self, swap):
        # The founder is a curator, not one of the invited members.
        swap["collection"].things.add(
            Thing.objects.create(
                code="DESK01", type="SWAP_THING", owner=swap["founder"], headline="Desk"
            )
        )

        response = _client(swap["founder"]).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 201, response.data
        assert response.data["status"] == "OPEN"

    def test_a_swap_that_has_been_closed_takes_no_new_requests(self, swap):
        # From a page opened before the group was closed: the service refuses on its own.
        swap["collection"].status = Collection.Status.INACTIVE
        swap["collection"].save(update_fields=["status"])

        with pytest.raises(swap_service.SwapError) as refused:
            swap_service.request_swap(Thing.objects.get(code="BIKE01"), swap["asker"])

        assert refused.value.refusal.code == "swap_not_a_swap"
        assert not SwapRequest.objects.exists()

    def test_not_ones_own_thing(self, swap):
        response = _client(swap["owner"]).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 400
        assert response.data["code"] == "cannot_request_own_thing"

    def test_not_from_outside_the_group(self, swap):
        swap["collection"].visibility = Collection.Visibility.PUBLIC
        swap["collection"].save()
        outsider = User.objects.create(code="OUTS01", email="lulu@your-domain.test", name="Lulu")

        response = _client(outsider).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 403
        assert response.data["code"] == "not_a_member"

    def test_a_thing_outside_a_swap_cannot_be_asked_for_as_one(self, user, user2, collection):
        chair = Thing.objects.create(code="CHAI01", type="GIFT_THING", owner=user, headline="Chair")
        collection.things.add(chair)
        collection.invites.add(user2)

        response = _client(user2).post("/api/v1/things/CHAI01/swap/", format="json")

        assert response.status_code == 400
        assert response.data["code"] == "swap_not_a_swap"

    def test_nor_is_a_gift_that_sits_in_a_swap(self, swap):
        chair = Thing.objects.create(
            code="CHAI01", type="GIFT_THING", owner=swap["owner"], headline="Chair"
        )
        swap["collection"].things.add(chair)

        response = _client(swap["asker"]).post("/api/v1/things/CHAI01/swap/", format="json")

        assert response.status_code == 400
        assert response.data["code"] == "swap_not_a_swap"
        assert not SwapRequest.objects.exists()

    def test_again_once_the_last_one_has_ended(self, swap):
        first = _ask(swap)["code"]
        _move(swap["owner"], first, "reject")

        response = _client(swap["asker"]).post("/api/v1/things/BIKE01/swap/", format="json")

        assert response.status_code == 201, response.data
        assert response.data["code"] != first

    def test_not_a_thing_hidden_between_reading_it_and_locking_it(self, swap):
        stale = swap["bike"]
        Thing.objects.filter(code="BIKE01").update(status="INACTIVE")

        with pytest.raises(swap_service.SwapError) as refused:
            swap_service.request_swap(stale, swap["asker"])

        assert (refused.value.status_code, refused.value.refusal.code) == (
            400,
            "thing_unavailable",
        )
        assert not SwapRequest.objects.exists()

    def test_nor_is_a_swap_requested_like_a_gift(self, swap):
        response = _client(swap["asker"]).post("/api/v1/things/BIKE01/request/", format="json")

        assert response.status_code == 400
        assert response.data["code"] == "swap_not_requestable"
        assert Thing.objects.get(code="BIKE01").status == "ACTIVE"


class TestOffering:
    def test_the_owner_proposes_one_to_three_of_the_askers_things(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "offer", ["HELM01", "LAMP01"])

        assert response.status_code == 200, response.data
        assert response.data["turn"] == "REQUESTER"
        assert [t["code"] for t in response.data["offered"]] == ["HELM01", "LAMP01"]
        assert response.data["history"][-1]["things"] == ["HELM01", "LAMP01"]
        assert response.data["history"][-1]["by"] == "OWNER"

    @pytest.mark.parametrize(
        "things",
        [
            [],
            ["HELM01", "LAMP01", "BOOK01", "KETL01"],  # four
            ["BIKE01"],  # the thing asked for, the owner's own
            ["RADI01"],  # hidden
            ["NOPE01"],
        ],
    )
    def test_anything_else_is_refused(self, swap, things):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "offer", things)

        assert response.status_code == 400
        assert response.data["code"] == "swap_offer_invalid"
        assert response.data["params"] == {"max": 3}
        assert SwapRequest.objects.get(code=code).turn == "OWNER"

    def test_a_thing_of_another_kind_sitting_in_the_swap_is_not_theirs_to_offer(self, swap):
        chair = Thing.objects.create(
            code="CHAI01", type="GIFT_THING", owner=swap["asker"], headline="Chair"
        )
        swap["collection"].things.add(chair)
        data = _ask(swap)

        response = _move(swap["owner"], data["code"], "offer", ["CHAI01"])

        assert "CHAI01" not in [t["code"] for t in data["requester_things"]]
        assert response.status_code == 400
        assert response.data["code"] == "swap_offer_invalid"

    def test_each_entry_of_the_history_says_when_it_happened(self, swap):
        code = _ask(swap)["code"]

        with time_machine.travel("2027-01-06 12:00:00+00:00", tick=False):
            response = _move(swap["owner"], code, "offer", ["HELM01"])

        assert response.data["history"][-1]["at"] == "2027-01-06T12:00:00+00:00"

    def test_three_is_the_most(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "offer", ["HELM01", "LAMP01", "BOOK01"])

        assert response.status_code == 200, response.data
        on_the_table = ["BOOK01", "HELM01", "LAMP01"]
        assert sorted(t["code"] for t in response.data["offered"]) == on_the_table
        row = SwapRequest.objects.get(code=code)
        assert sorted(row.offered.values_list("code", flat=True)) == on_the_table
        assert row.turn == "REQUESTER"

    def test_the_asker_counters_in_turn_and_back_it_goes_with_no_limit(self, swap):
        code = _ask(swap)["code"]
        _move(swap["owner"], code, "offer", ["HELM01", "LAMP01"])

        for mover, things in [
            (swap["asker"], ["BOOK01"]),
            (swap["owner"], ["HELM01"]),
            (swap["asker"], ["KETL01"]),
        ]:
            response = _move(mover, code, "offer", things)
            assert response.status_code == 200, response.data

        assert response.data["turn"] == "OWNER"
        assert [entry["move"] for entry in response.data["history"]] == ["ask"] + ["offer"] * 4
        assert [entry["by"] for entry in response.data["history"]] == [
            "REQUESTER",
            "OWNER",
            "REQUESTER",
            "OWNER",
            "REQUESTER",
        ]

    def test_not_out_of_turn(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["asker"], code, "offer", ["HELM01"])

        assert response.status_code == 409
        assert response.data["code"] == "swap_not_your_turn"


class TestEnding:
    def test_whoever_has_the_turn_accepts_what_is_on_the_table(self, swap):
        code = _ask(swap)["code"]
        _move(swap["owner"], code, "offer", ["HELM01"])

        response = _move(swap["asker"], code, "accept")

        assert response.data["status"] == "AGREED"

    def test_but_not_with_nothing_on_it(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "accept")

        assert response.status_code == 400
        assert response.data["code"] == "swap_nothing_offered"

    def test_whoever_has_the_turn_rejects(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "reject")

        assert response.data["status"] == "REJECTED"

    def test_the_asker_withdraws_whenever(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["asker"], code, "withdraw")

        assert response.data["status"] == "WITHDRAWN"

    def test_the_owner_cannot_withdraw(self, swap):
        code = _ask(swap)["code"]

        response = _move(swap["owner"], code, "withdraw")

        assert response.status_code == 403
        assert response.data["code"] == "not_allowed"
        assert SwapRequest.objects.get(code=code).status == "OPEN"

    @pytest.mark.parametrize(
        "mover, move, offer_first",
        [
            ("owner", "reject", False),
            ("asker", "withdraw", False),
            ("asker", "accept", True),
        ],
    )
    def test_the_history_says_who_ended_it_and_how(self, swap, mover, move, offer_first):
        code = _ask(swap)["code"]
        if offer_first:
            _move(swap["owner"], code, "offer", ["HELM01"])

        assert _move(swap[mover], code, move).status_code == 200

        last = SwapRequest.objects.get(code=code).history[-1]
        side = "OWNER" if mover == "owner" else "REQUESTER"
        assert (last["by"], last["move"]) == (side, move)
        # And what was on the table when it ended.
        assert last["things"] == (["HELM01"] if offer_first else [])

    def test_somebody_who_is_neither_side_cannot_move_it(self, swap):
        code = _ask(swap)["code"]

        with pytest.raises(swap_service.SwapError) as refused:
            swap_service.reject(SwapRequest.objects.get(code=code), swap["founder"])

        assert (refused.value.status_code, refused.value.refusal.code) == (403, "not_allowed")
        assert SwapRequest.objects.get(code=code).status == "OPEN"

    def test_an_offer_changed_under_the_accept_is_refused_and_nothing_moves(
        self, swap, monkeypatch
    ):
        code = _ask(swap)["code"]
        _move(swap["owner"], code, "offer", ["HELM01"])
        real_locked_turn = swap_service._locked_turn

        def a_counter_lands_first(locked_swap, user, **kwargs):
            # Another move changes the table between the accept's read and its lock.
            SwapRequest.objects.get(code=code).offered.set(["LAMP01"])
            return real_locked_turn(locked_swap, user, **kwargs)

        monkeypatch.setattr(swap_service, "_locked_turn", a_counter_lands_first)

        response = _move(swap["asker"], code, "accept")

        assert response.status_code == 409
        assert response.data["code"] == "swap_not_your_turn"
        assert SwapRequest.objects.get(code=code).status == "OPEN"
        assert Thing.objects.get(code="BIKE01").owner_id == swap["owner"].code

    def test_nothing_moves_once_it_has_ended(self, swap):
        code = _ask(swap)["code"]
        _move(swap["owner"], code, "reject")

        response = _move(swap["owner"], code, "offer", ["HELM01"])

        assert response.status_code == 400
        assert response.data["code"] == "swap_not_open"


class TestWhoSeesIt:
    def test_somebody_else_gets_nothing_as_if_it_did_not_exist(self, swap):
        code = _ask(swap)["code"]
        founder = _client(swap["founder"])

        assert founder.get(f"/api/v1/swaps/{code}/").status_code == 404
        assert founder.post(f"/api/v1/swaps/{code}/reject/").status_code == 404
        assert founder.get("/api/v1/swaps/").data == []

    def test_each_side_lists_it_and_knows_whose_turn_it_is(self, swap):
        _ask(swap)

        (asker_row,) = _client(swap["asker"]).get("/api/v1/swaps/").data
        (owner_row,) = _client(swap["owner"]).get("/api/v1/swaps/").data

        assert (asker_row["my_turn"], owner_row["my_turn"]) == (False, True)
        assert owner_row["requester"] == {"code": "LILI01", "name": "Lili"}


class TestInNegotiation:
    def test_the_thing_asked_for_and_the_ones_on_the_table_say_so(self, swap):
        code = _ask(swap)["code"]
        _move(swap["owner"], code, "offer", ["HELM01"])
        client = _client(swap["asker"])

        states = {
            c: client.get(f"/api/v1/things/{c}/").data["in_negotiation"]
            for c in ("BIKE01", "HELM01", "LAMP01")
        }

        assert states == {"BIKE01": True, "HELM01": True, "LAMP01": False}

    def test_not_once_it_has_ended(self, swap):
        code = _ask(swap)["code"]
        _move(swap["asker"], code, "withdraw")

        assert _client(swap["asker"]).get("/api/v1/things/BIKE01/").data["in_negotiation"] is False

    def test_a_thing_outside_a_swap_has_no_such_state(self, user, thing):
        assert _client(user).get(f"/api/v1/things/{thing.code}/").data["in_negotiation"] is None

    def test_the_collection_page_reads_it_with_no_query_per_thing(self, swap):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        _ask(swap)
        client = _client(swap["asker"])
        with CaptureQueriesContext(connection) as few:
            client.get("/api/v1/collections/SWAP01/")
        for i in range(4):
            extra = Thing.objects.create(
                code=f"XTRA0{i}", type="SWAP_THING", owner=swap["owner"], headline=f"X{i}"
            )
            swap["collection"].things.add(extra)
        with CaptureQueriesContext(connection) as many:
            page = client.get("/api/v1/collections/SWAP01/")

        assert len(many.captured_queries) == len(few.captured_queries)
        assert {t["code"]: t["in_negotiation"] for t in page.data["things"]}["BIKE01"] is True


def _another_swap_with_an_open_negotiation(swap):
    """A second swap, with a thing of its own asked for in an open negotiation."""
    other = Collection.objects.create(
        code="SWAP02",
        owner=swap["founder"],
        headline="Another swap",
        kind=Collection.Kind.SWAP,
        mode=Collection.Mode.COMMUNITY,
        allowed_thing_types=["SWAP_THING"],
    )
    other.invites.add(swap["owner"], swap["asker"])
    elsewhere = Thing.objects.create(
        code="ELSE01", type="SWAP_THING", owner=swap["owner"], headline="Elsewhere"
    )
    other.things.add(elsewhere)
    SwapRequest.objects.create(
        thing=elsewhere, owner=swap["owner"], requester=swap["asker"], collection=other
    )
    return other


class TestOnACollectionsPageOnlyItsOwnNegotiationsAreRead:
    def test_the_codes_read_for_a_collection_are_its_own(self, swap):
        from core.services.swap_service import negotiating_thing_codes

        _ask(swap)
        _another_swap_with_an_open_negotiation(swap)

        assert negotiating_thing_codes(swap["collection"]) == {"BIKE01"}
        assert negotiating_thing_codes() == {"BIKE01", "ELSE01"}

    def test_the_page_asks_only_for_its_own_collections(self, swap):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        _ask(swap)
        _another_swap_with_an_open_negotiation(swap)
        client = _client(swap["asker"])

        with CaptureQueriesContext(connection) as page:
            response = client.get("/api/v1/collections/SWAP01/")

        reads = [
            q["sql"]
            for q in page.captured_queries
            if '"swap_requests"."status"' in q["sql"] and "OPEN" in q["sql"]
        ]
        assert reads, "the page read no negotiations at all"
        assert all("SWAP01" in sql for sql in reads), reads
        assert {t["code"]: t["in_negotiation"] for t in response.data["things"]}["BIKE01"] is True


class TestTheSwapCollection:
    def test_with_no_mode_named_it_is_a_community(self, authenticated_client):
        response = authenticated_client.post(
            "/api/v1/collections/", {"headline": "Swap", "kind": "SWAP"}, format="json"
        )

        assert response.status_code == 201, response.data
        assert Collection.objects.get(headline="Swap").mode == "COMMUNITY"

    def test_a_thing_in_it_has_no_price(self, swap):
        response = _client(swap["asker"]).post(
            "/api/v1/things/",
            {"headline": "Vase", "thumbnail": "img/x", "collection_code": "SWAP01", "fee": "5.00"},
            format="json",
        )

        assert response.status_code == 400
        assert "fee" in response.data

    def test_a_member_puts_one_in(self, swap):
        response = _client(swap["asker"]).post(
            "/api/v1/things/",
            {"headline": "Vase", "thumbnail": "img/x", "collection_code": "SWAP01"},
            format="json",
        )

        assert response.status_code == 201, response.data
        assert Thing.objects.get(headline="Vase").type == "SWAP_THING"


class TestWhetherTheReaderCanAsk:
    def test_only_with_something_of_theirs_on_offer_there(self, swap):
        lolo = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
        swap["collection"].invites.add(lolo)

        lili_sees = _client(swap["asker"]).get("/api/v1/things/BIKE01/").data
        lolo_sees = _client(lolo).get("/api/v1/things/BIKE01/").data

        assert (lili_sees["swap_offerable"], lolo_sees["swap_offerable"]) == (True, False)

    def test_a_hidden_thing_does_not_count(self, swap):
        Thing.objects.filter(owner=swap["asker"]).update(status="INACTIVE")

        assert _client(swap["asker"]).get("/api/v1/things/BIKE01/").data["swap_offerable"] is False

    def test_a_thing_outside_a_swap_has_no_such_state(self, user, thing):
        assert _client(user).get(f"/api/v1/things/{thing.code}/").data["swap_offerable"] is None


_RATE_LIMITED = {
    "RATELIMIT_ENABLE": True,
    "CACHES": {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "swap-rate-limit",
        }
    },
}


@pytest.fixture
def rate_limited(settings):
    from django.core.cache import caches

    for name, value in _RATE_LIMITED.items():
        setattr(settings, name, value)
    caches["default"].clear()
    yield
    caches["default"].clear()


class TestHowOftenOnePersonMayAct:
    """Each request to swap and each move mails the other side: an hourly cap per
    person, counted whatever the answer, as for a request to borrow."""

    @pytest.mark.usefixtures("still_clock")
    def test_the_twenty_fifth_request_to_swap_in_an_hour_is_refused(self, swap, rate_limited):
        client = _client(swap["asker"])

        answers = [client.post("/api/v1/things/BIKE01/swap/", {}, format="json") for _ in range(25)]

        assert 429 not in [r.status_code for r in answers[:24]]
        assert answers[24].status_code == 429

    @pytest.mark.usefixtures("still_clock")
    def test_the_forty_ninth_move_in_an_hour_is_refused(self, swap, rate_limited):
        code = _ask(swap)["code"]
        client = _client(swap["asker"])

        answers = [
            client.post(f"/api/v1/swaps/{code}/reject/", {}, format="json") for _ in range(49)
        ]

        assert 429 not in [r.status_code for r in answers[:48]]
        assert answers[48].status_code == 429
