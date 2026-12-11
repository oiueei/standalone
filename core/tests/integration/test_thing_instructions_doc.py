"""A thing's «Instructions»: an optional PDF the people who manage it upload, that
anyone who can see the thing can open, and that travels as a link in the emails that
say the thing is the reader's now (and in no other)."""

from datetime import date, time, timedelta

import pytest
from django.core import mail
from rest_framework.test import APIClient

from core.models import BookingPeriod, Collection, SwapRequest, Thing
from core.services import asset_cleanup, email_service
from core.utils import doc_asset_url

pytestmark = pytest.mark.django_db

DOC = "oiueei/documents/instructions-1"
URL = "/api/v1/things/{}/"


def _doc_url():
    return doc_asset_url(DOC)


@pytest.fixture
def with_doc(thing):
    thing.instructions_doc = DOC
    thing.save(update_fields=["instructions_doc"])
    return thing


class TestWhoWritesIt:
    def test_the_owner_uploads_and_removes_it(self, authenticated_client, thing):
        response = authenticated_client.patch(
            URL.format(thing.code), {"instructions_doc": DOC}, format="json"
        )
        assert response.status_code == 200
        thing.refresh_from_db()
        assert thing.instructions_doc == DOC

        response = authenticated_client.patch(
            URL.format(thing.code), {"instructions_doc": ""}, format="json"
        )
        assert response.status_code == 200
        thing.refresh_from_db()
        assert thing.instructions_doc == ""

    def test_someone_who_does_not_manage_the_thing_cannot(self, authenticated_client2, thing):
        response = authenticated_client2.patch(
            URL.format(thing.code), {"instructions_doc": DOC}, format="json"
        )
        assert response.status_code in (403, 404)
        thing.refresh_from_db()
        assert thing.instructions_doc == ""

    def test_a_key_from_another_folder_is_refused(self, authenticated_client, thing):
        response = authenticated_client.patch(
            URL.format(thing.code),
            {"instructions_doc": "oiueei/things/photo-1"},
            format="json",
        )
        assert response.status_code == 400
        assert "instructions_doc" in response.data

    def test_it_is_accepted_when_the_thing_is_created(self, authenticated_client, collection):
        response = authenticated_client.post(
            "/api/v1/things/",
            {
                "headline": "Tarta",
                "thumbnail": "oiueei/things/t1",
                "collection_code": collection.code,
                "instructions_doc": DOC,
            },
            format="json",
        )
        assert response.status_code == 201, response.data
        assert Thing.objects.get(code=response.data["code"]).instructions_doc == DOC


class TestWhoReadsIt:
    def test_whoever_sees_the_thing_gets_the_link(self, thing, with_doc, collection, user2):
        collection.visibility = Collection.Visibility.PUBLIC
        collection.save(update_fields=["visibility"])
        anonymous = APIClient().get(URL.format(thing.code))
        assert anonymous.status_code == 200
        assert anonymous.data["instructions_doc_url"] == _doc_url()

    def test_a_member_gets_it_and_not_the_raw_key(self, thing, with_doc, collection, user2):
        collection.invites.add(user2)
        client = APIClient()
        client.force_authenticate(user2)
        data = client.get(URL.format(thing.code)).data
        assert data["instructions_doc_url"] == _doc_url()
        assert data["instructions_doc"] == ""

    def test_the_manager_gets_the_raw_key_for_the_form(self, authenticated_client, with_doc):
        data = authenticated_client.get(URL.format(with_doc.code)).data
        assert data["instructions_doc"] == DOC
        assert data["instructions_doc_url"] == _doc_url()

    def test_without_a_document_the_link_is_null(self, authenticated_client, thing):
        assert authenticated_client.get(URL.format(thing.code)).data["instructions_doc_url"] is None


def test_the_orphan_sweep_keeps_a_document_a_thing_holds(with_doc):
    assert DOC in asset_cleanup.referenced_keys()
    assert asset_cleanup.is_referenced(DOC)


def _booking(thing, requester, owner, **extra):
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type=thing.type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=owner,
        status=BookingPeriod.Status.ACCEPTED,
        **extra,
    )


def _stretch(thing, requester, owner):
    """A booking of a shared thing, by the hour: what the cede emails speak of."""
    day = date.today() + timedelta(days=2)
    return _booking(
        thing,
        requester,
        owner,
        start_date=day,
        end_date=day + timedelta(days=1),
        start_time=time(10),
        end_time=time(12),
    )


def _sent():
    assert len(mail.outbox) == 1
    message = mail.outbox[0]
    return message.body, message.alternatives[0][0]


def _carries(body_html):
    body, html = body_html
    return DOC in body and DOC in html


class TestTheEmailsThatConfirm:
    def test_an_accepted_decision_carries_it(self, user, user2, with_doc, collection):
        booking = _booking(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_booking_decision_email(booking, with_doc, accepted=True)
        assert _carries(_sent())

    def test_an_accepted_decision_in_a_network_carries_it(self, user, user2, with_doc, collection):
        collection.mode = Collection.Mode.NETWORK
        collection.kind = Collection.Kind.LIBRARY
        collection.save(update_fields=["mode", "kind"])
        booking = _booking(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_booking_decision_email(
            booking, with_doc, accepted=True, collection=collection
        )
        assert _carries(_sent())

    def test_a_refusal_never_does(self, user, user2, with_doc, collection):
        booking = _booking(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_booking_decision_email(booking, with_doc, accepted=False)
        assert not _carries(_sent())

    def test_a_decision_on_a_thing_without_one_has_no_instructions(
        self, user, user2, thing, collection
    ):
        booking = _booking(thing, user2, user)
        mail.outbox.clear()
        email_service.send_booking_decision_email(booking, thing, accepted=True)
        body, html = _sent()
        assert "nstruc" not in body
        assert "instructions" not in html.lower()

    def test_a_confirmed_reservation_carries_it(self, user, user2, with_doc, collection):
        with_doc.type = Thing.Type.RESERVE_THING
        with_doc.save(update_fields=["type"])
        booking = _booking(
            with_doc,
            user2,
            user,
            start_date=date.today() + timedelta(days=2),
            end_date=date.today() + timedelta(days=3),
        )
        mail.outbox.clear()
        email_service.send_reservation_confirmed_email(user2, with_doc, booking, collection)
        assert _carries(_sent())

    def test_a_request_that_waits_for_a_decision_does_not(self, user, user2, with_doc, collection):
        booking = _booking(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_booking_confirmation_email(user2, with_doc, booking, collection)
        assert not _carries(_sent())

    @pytest.mark.parametrize("outcome", ["ceded", "freed"])
    def test_a_booking_given_up_or_freed_carries_it_to_whoever_receives_it(
        self, user, user2, with_doc, collection, outcome
    ):
        request = _stretch(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_cede_outcome_email(user2.email, "Lala", with_doc, request, outcome)
        assert _carries(_sent())

    @pytest.mark.parametrize("outcome", ["kept", "expired"])
    def test_a_booking_not_given_up_does_not(self, user, user2, with_doc, collection, outcome):
        request = _stretch(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_cede_outcome_email(user2.email, "Lala", with_doc, request, outcome)
        assert not _carries(_sent())

    def test_the_holder_who_gave_it_up_is_not_sent_it(self, user, user2, with_doc, collection):
        request = _stretch(with_doc, user2, user)
        mail.outbox.clear()
        email_service.send_cede_done_email(user.email, "Lala", "Lele", with_doc, request)
        assert not _carries(_sent())


class TestASwapSendsEachSideWhatItReceives:
    @pytest.fixture
    def swap(self, user, user2):
        collection = Collection.objects.create(
            code="SWAP01",
            owner=user,
            headline="Swap",
            kind=Collection.Kind.SWAP,
            mode=Collection.Mode.COMMUNITY,
            allowed_thing_types=["SWAP_THING"],
        )
        collection.invites.add(user2)
        asked = Thing.objects.create(
            code="BIKE01", type="SWAP_THING", owner=user, headline="Bike",
            instructions_doc="oiueei/documents/bike-doc",
        )  # fmt: skip
        offered = Thing.objects.create(
            code="HELM01", type="SWAP_THING", owner=user2, headline="Helmet",
            instructions_doc="oiueei/documents/helmet-doc",
        )  # fmt: skip
        collection.things.add(asked, offered)
        negotiation = SwapRequest.objects.create(
            collection=collection, thing=asked, requester=user2, owner=user
        )
        SwapRequest.offered.through.objects.create(
            swaprequest_id=negotiation.code, thing_id="HELM01"
        )
        return negotiation

    def test_agreeing_sends_the_asker_the_asked_things_and_the_owner_the_offered_ones(self, swap):
        mail.outbox.clear()
        email_service.send_swap_move_email(
            swap.requester.email, swap, "accept", reader_side="REQUESTER", other_name="Lala"
        )
        body = mail.outbox[0].body
        assert "bike-doc" in body and "helmet-doc" not in body

        mail.outbox.clear()
        email_service.send_swap_move_email(
            swap.owner.email, swap, "accept", reader_side="OWNER", other_name="Lele"
        )
        body = mail.outbox[0].body
        assert "helmet-doc" in body and "bike-doc" not in body

    def test_a_move_that_is_not_the_agreement_sends_none(self, swap):
        mail.outbox.clear()
        email_service.send_swap_move_email(
            swap.owner.email, swap, "ask", reader_side="OWNER", other_name="Lele"
        )
        assert "-doc" not in mail.outbox[0].body


def test_the_owners_copy_of_their_data_carries_the_link(user, with_doc):
    from core.services.export_service import build_account_export

    things = build_account_export(user)["things"]
    assert [t["instructions_url"] for t in things] == [_doc_url()]
