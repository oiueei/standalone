"""The endpoints that connect, sync and disconnect a curator's Google Calendar.

Google is replaced by the client's functions mocked. What is checked: only the
collection's curators reach them, they do not exist without the deployment's Google
client, the OAuth state cannot be forged, replayed late or finished by somebody else,
a connection saves a sealed link to a calendar named after the collection and syncs it
once, and disconnecting leaves no row behind.
"""

from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
import time_machine
from django.core import signing
from django.db import DatabaseError
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, User
from core.models.google_calendar import GoogleCalendarEvent, GoogleCalendarLink
from core.services import google_calendar_service as gc
from core.views import google_calendar as views
from core.views.google_calendar import INLINE_SYNC_MAX_CALLS, INLINE_SYNC_SECONDS, STATE_SALT

pytestmark = pytest.mark.django_db

BASE = "/api/v1/collections/{}/google-calendar/"
CALLBACK = "/api/v1/google-calendar/callback/"


@pytest.fixture(autouse=True)
def configured(settings):
    settings.GOOGLE_CALENDAR_CLIENT_ID = "client-id"
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret"


@pytest.fixture
def shed(user):
    return Collection.objects.create(
        code="GVSHD1",
        owner=user,
        headline='{"en": "The shed", "es": "El taller"}',
        language="es",
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
    )


@pytest.fixture
def google():
    with (
        mock.patch.object(
            gc, "exchange_code", return_value={"refresh_token": "r1", "access_token": "a1"}
        ) as exchange,
        mock.patch.object(gc, "create_calendar", return_value="new-cal") as create,
        mock.patch.object(gc, "calendar_exists", return_value=True) as exists,
        mock.patch.object(gc, "access_token", return_value="a1") as token,
        mock.patch.object(gc, "put_event") as put,
        mock.patch.object(gc, "delete_event") as delete,
        mock.patch.object(gc, "revoke") as revoke,
    ):
        yield mock.Mock(
            exchange=exchange,
            create=create,
            exists=exists,
            token=token,
            put=put,
            delete=delete,
            revoke=revoke,
        )


def _as(api_client, who):
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(who).access_token}")
    return api_client


def _state(user_code, collection_code):
    return signing.TimestampSigner(salt=STATE_SALT).sign_object(
        {"u": user_code, "c": collection_code, "n": "nonce"}
    )


def _connect_state(client, shed):
    url = client.post(f"{BASE.format(shed.code)}connect/").data["url"]
    return parse_qs(urlparse(url).query)["state"][0]


class TestWhoMayAsk:
    def test_a_member_is_refused_everywhere(self, api_client, shed, user2, google):
        shed.invites.add(user2)
        client = _as(api_client, user2)
        base = BASE.format(shed.code)

        answers = [
            client.get(base),
            client.post(f"{base}connect/"),
            client.post(f"{base}sync/"),
            client.delete(base),
        ]

        assert [a.status_code for a in answers] == [403, 403, 403, 403]
        for call in (google.exchange, google.create, google.exists, google.token, google.put):
            call.assert_not_called()
        google.delete.assert_not_called()
        google.revoke.assert_not_called()

    def test_without_the_variables_everything_is_not_found(
        self, authenticated_client, shed, settings, google
    ):
        settings.GOOGLE_CALENDAR_CLIENT_SECRET = ""
        base = BASE.format(shed.code)

        answers = [
            authenticated_client.get(base),
            authenticated_client.post(f"{base}connect/"),
            authenticated_client.post(f"{base}sync/"),
            authenticated_client.delete(base),
            authenticated_client.get(CALLBACK, {"code": "c", "state": "s"}),
        ]

        assert [a.status_code for a in answers] == [404] * 5


class TestStatus:
    def test_not_connected(self, authenticated_client, shed):
        data = authenticated_client.get(BASE.format(shed.code)).data

        assert data == {
            "enabled": True,
            "connected": False,
            "status": None,
            "connected_at": None,
            "last_synced_at": None,
        }

    def test_one_curator_never_sees_anothers_link(self, api_client, shed, user, user2):
        shed.invites.add(user2)
        shed.co_owners.add(user2)
        link = GoogleCalendarLink(collection=shed, user=user, calendar_id="cal")
        link.keep_refresh_token("r1")
        link.save()

        data = _as(api_client, user2).get(BASE.format(shed.code)).data

        assert data["connected"] is False


class TestTheCallback:
    def test_the_happy_path_saves_a_sealed_link_and_syncs_it(
        self, authenticated_client, shed, user, google
    ):
        state = _connect_state(authenticated_client, shed)
        # Long and distinctive: a short one could turn up by chance inside the sealed text.
        secret = "1//refresh-token-from-google"
        google.exchange.return_value = {"refresh_token": secret, "access_token": "a1"}

        response = authenticated_client.get(CALLBACK, {"code": "the-code", "state": state})

        assert response.status_code == 302
        assert response["Location"] == "/shed/GVSHD1/google-calendar?connected=1"
        google.exchange.assert_called_once_with("the-code")
        # Named after the collection, in the collection's language.
        google.create.assert_called_once_with("a1", "OIUEEI · El taller")
        link = GoogleCalendarLink.objects.get(collection=shed, user=user)
        assert link.calendar_id == "new-cal"
        assert secret not in link.refresh_token
        assert link.opened_refresh_token() == secret
        assert link.last_synced_at is not None

    @pytest.mark.parametrize("problem", ["tampered", "expired", "someone_elses"])
    def test_a_bad_state_saves_nothing(
        self, authenticated_client, shed, user, user2, google, problem
    ):
        state = _state(user.code, shed.code)
        if problem == "tampered":
            state = state[:-2] + ("aa" if not state.endswith("aa") else "bb")
        elif problem == "someone_elses":
            shed.invites.add(user2)
            shed.co_owners.add(user2)
            state = _state(user2.code, shed.code)

        if problem == "expired":
            with time_machine.travel(timezone.now() + timezone.timedelta(minutes=11)):
                response = authenticated_client.get(CALLBACK, {"code": "c", "state": state})
        else:
            response = authenticated_client.get(CALLBACK, {"code": "c", "state": state})

        assert response.status_code == 302
        assert "error=state" in response["Location"]
        google.exchange.assert_not_called()
        assert not GoogleCalendarLink.objects.exists()

    def test_a_browser_with_no_session_is_sent_back_not_shown_a_401(
        self, api_client, shed, user, google
    ):
        response = api_client.get(CALLBACK, {"code": "c", "state": _state(user.code, shed.code)})

        assert response.status_code == 302
        assert response["Location"] == "/shed/GVSHD1/google-calendar?error=state"
        assert not GoogleCalendarLink.objects.exists()

    def test_a_refusal_at_googles_end_comes_back_as_denied(
        self, authenticated_client, shed, user, google
    ):
        response = authenticated_client.get(
            CALLBACK, {"error": "access_denied", "state": _state(user.code, shed.code)}
        )

        assert response["Location"] == "/shed/GVSHD1/google-calendar?error=denied"
        assert not GoogleCalendarLink.objects.exists()

    @pytest.mark.parametrize("failing", ["exchange", "create"])
    def test_google_failing_while_connecting_saves_no_link(
        self, authenticated_client, shed, user, google, failing
    ):
        """Exchanging the code or creating the calendar fails: the curator is sent back
        with ``error=google`` and no link is left behind with a token and no calendar."""
        getattr(google, failing).side_effect = gc.GoogleCalendarError(
            "Google answered 503", retryable=True, status=503
        )

        response = authenticated_client.get(
            CALLBACK, {"code": "c", "state": _state(user.code, shed.code)}
        )

        assert response.status_code == 302
        assert response["Location"] == "/shed/GVSHD1/google-calendar?error=google"
        assert not GoogleCalendarLink.objects.exists()

    def test_reconnecting_keeps_the_calendar_while_it_exists(
        self, authenticated_client, shed, user, google
    ):
        link = GoogleCalendarLink(
            collection=shed, user=user, calendar_id="old-cal", status="BROKEN"
        )
        link.keep_refresh_token("old")
        link.save()
        GoogleCalendarEvent.objects.create(link=link, booking_code="BK0001", fingerprint="x")

        # The first sync would tidy the ledger on its own (BK0001 is no booking): kept
        # out, so what is checked is what the callback itself does.
        with mock.patch.object(gc, "sync_link") as sync:
            authenticated_client.get(CALLBACK, {"code": "c", "state": _state(user.code, shed.code)})

        sync.assert_called_once()
        assert sync.call_args.kwargs["max_calls"] == INLINE_SYNC_MAX_CALLS
        link.refresh_from_db()
        google.exists.assert_called_once_with("a1", "old-cal")
        google.create.assert_not_called()
        assert link.calendar_id == "old-cal"
        # The calendar still holds what the ledger says it does: the next sync does
        # not put those events again.
        assert list(link.events.values_list("booking_code", flat=True)) == ["BK0001"]
        assert link.opened_refresh_token() == "r1"
        assert link.status == GoogleCalendarLink.Status.OK

    def test_reconnecting_after_the_calendar_was_deleted_creates_a_new_one(
        self, authenticated_client, shed, user, google
    ):
        link = GoogleCalendarLink(
            collection=shed, user=user, calendar_id="deleted-cal", status="BROKEN"
        )
        link.keep_refresh_token("old")
        link.save()
        GoogleCalendarEvent.objects.create(link=link, booking_code="BK0001", fingerprint="x")
        google.exists.return_value = False

        authenticated_client.get(CALLBACK, {"code": "c", "state": _state(user.code, shed.code)})

        link.refresh_from_db()
        google.create.assert_called_once()
        assert link.calendar_id == "new-cal"
        assert link.status == GoogleCalendarLink.Status.OK
        # The new calendar holds nothing of the old ledger.
        assert not link.events.filter(booking_code="BK0001").exists()

    def test_the_first_sync_stops_15_seconds_after_the_request_began(
        self, authenticated_client, shed, user, google
    ):
        now = [1000.0]
        clock = mock.Mock()
        clock.monotonic.side_effect = lambda: now[0]

        def slow_exchange(code):
            now[0] += 20.0  # Google took its time answering
            return {"refresh_token": "r1", "access_token": "a1"}

        google.exchange.side_effect = slow_exchange
        with (
            mock.patch.object(views, "time", clock),
            mock.patch.object(gc, "sync_link") as sync,
        ):
            authenticated_client.get(CALLBACK, {"code": "c", "state": _state(user.code, shed.code)})

        sync.assert_called_once()
        assert sync.call_args.kwargs == {
            "max_calls": INLINE_SYNC_MAX_CALLS,
            "deadline": 1000.0 + INLINE_SYNC_SECONDS,
        }

    def test_a_link_that_cannot_be_saved_keeps_its_ledger(
        self, authenticated_client, shed, user, google
    ):
        link = GoogleCalendarLink(
            collection=shed, user=user, calendar_id="deleted-cal", status="BROKEN"
        )
        link.keep_refresh_token("old")
        link.save()
        GoogleCalendarEvent.objects.create(link=link, booking_code="BK0001", fingerprint="x")
        google.exists.return_value = False

        with (
            mock.patch.object(GoogleCalendarLink, "save", side_effect=DatabaseError("down")),
            pytest.raises(DatabaseError),
        ):
            authenticated_client.get(CALLBACK, {"code": "c", "state": _state(user.code, shed.code)})

        link.refresh_from_db()
        assert link.calendar_id == "deleted-cal"
        assert list(link.events.values_list("booking_code", flat=True)) == ["BK0001"]

    def test_a_failed_first_sync_still_connects(self, authenticated_client, shed, user, google):
        with mock.patch.object(gc, "sync_link", side_effect=RuntimeError("down")):
            response = authenticated_client.get(
                CALLBACK, {"code": "c", "state": _state(user.code, shed.code)}
            )

        assert response["Location"].endswith("connected=1")
        assert GoogleCalendarLink.objects.filter(collection=shed, user=user).exists()


class TestSyncAndDisconnect:
    @pytest.fixture
    def link(self, shed, user):
        link = GoogleCalendarLink(collection=shed, user=user, calendar_id="cal")
        link.keep_refresh_token("r1")
        link.save()
        GoogleCalendarEvent.objects.create(link=link, booking_code="BK0001", fingerprint="x")
        return link

    def test_sync_now_answers_the_links_state(self, authenticated_client, shed, link, google):
        data = authenticated_client.post(f"{BASE.format(shed.code)}sync/").data

        assert data["connected"] is True
        assert data["last_synced_at"] is not None
        assert data["error"] == ""

    def test_sync_now_runs_a_capped_pass_and_says_it_was_whole(
        self, authenticated_client, shed, link, google
    ):
        with mock.patch.object(gc, "sync_link", wraps=gc.sync_link) as sync:
            data = authenticated_client.post(f"{BASE.format(shed.code)}sync/").data

        assert sync.call_args.kwargs["max_calls"] == INLINE_SYNC_MAX_CALLS
        assert data["partial"] is False

    def test_sync_now_stops_15_seconds_after_the_request_began(
        self, authenticated_client, shed, link, google
    ):
        clock = mock.Mock()
        clock.monotonic.return_value = 500.0
        with (
            mock.patch.object(views, "time", clock),
            mock.patch.object(gc, "sync_link", wraps=gc.sync_link) as sync,
        ):
            authenticated_client.post(f"{BASE.format(shed.code)}sync/")

        sync.assert_called_once_with(
            link, max_calls=INLINE_SYNC_MAX_CALLS, deadline=500.0 + INLINE_SYNC_SECONDS
        )

    def test_sync_now_says_when_the_rest_is_left_for_the_job(
        self, authenticated_client, shed, link, google
    ):
        capped = {"put": 20, "deleted": 0, "broken": False, "error": "", "dropped": False}
        with mock.patch.object(gc, "sync_link", return_value={**capped, "partial": True}):
            data = authenticated_client.post(f"{BASE.format(shed.code)}sync/").data

        assert data["partial"] is True
        assert data["connected"] is True

    def test_sync_now_says_at_once_that_google_refused_the_token(
        self, authenticated_client, shed, link, google
    ):
        google.token.side_effect = gc.GoogleCalendarError(
            "Google answered 400 invalid_grant", retryable=False, reason="invalid_grant"
        )

        data = authenticated_client.post(f"{BASE.format(shed.code)}sync/").data

        assert data["status"] == GoogleCalendarLink.Status.BROKEN
        assert data["error"] == "Google answered 400 invalid_grant"

    def test_disconnecting_revokes_once_committed_and_leaves_no_row(
        self, authenticated_client, shed, link, google, django_capture_on_commit_callbacks
    ):
        with django_capture_on_commit_callbacks(execute=True):
            response = authenticated_client.delete(BASE.format(shed.code))

        assert response.status_code == 204
        google.revoke.assert_called_once_with("r1")
        assert not GoogleCalendarLink.objects.exists()
        assert not GoogleCalendarEvent.objects.exists()

    def test_disconnecting_with_no_link_of_ones_own_touches_nobody_elses(
        self, authenticated_client, shed, user2, google, django_capture_on_commit_callbacks
    ):
        shed.invites.add(user2)
        shed.co_owners.add(user2)
        theirs = GoogleCalendarLink(collection=shed, user=user2, calendar_id="their-cal")
        theirs.keep_refresh_token("theirs")
        theirs.save()

        with django_capture_on_commit_callbacks(execute=True):
            response = authenticated_client.delete(BASE.format(shed.code))

        assert response.status_code == 204
        google.revoke.assert_not_called()
        assert list(GoogleCalendarLink.objects.values_list("pk", flat=True)) == [theirs.pk]

    def test_a_failed_revoke_still_forgets_the_link(
        self, authenticated_client, shed, link, google, django_capture_on_commit_callbacks
    ):
        google.revoke.side_effect = gc.GoogleCalendarError("down", retryable=True)

        with django_capture_on_commit_callbacks(execute=True):
            response = authenticated_client.delete(BASE.format(shed.code))

        assert response.status_code == 204
        google.revoke.assert_called_once_with("r1")
        assert not GoogleCalendarLink.objects.exists()


def test_deleting_the_account_takes_the_link_with_it(shed, user):
    link = GoogleCalendarLink(collection=shed, user=user, calendar_id="cal")
    link.keep_refresh_token("r1")
    link.save()

    User.objects.filter(pk=user.pk).delete()

    assert not GoogleCalendarLink.objects.exists()
