"""The Google Calendar REST client, with ``requests`` mocked: no call leaves the machine.

What it guards: each call goes to the documented endpoint with the body Google expects
(the one permission, an offline consent, the registered redirect URI in both halves of
the OAuth dance); a refused token is not retried and a slow or broken Google is; an
insert of an event Google already has becomes an update; a deleted event counts as
done; and a link keeps its refresh token sealed in the database.
"""

import datetime
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
import requests
from django.db import connection
from django.test import override_settings

from core.models import Collection, User
from core.models.google_calendar import GoogleCalendarLink
from core.services import google_calendar_service as gc


@pytest.fixture
def configured(settings):
    settings.GOOGLE_CALENDAR_CLIENT_ID = "client-id"
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret"
    settings.GOOGLE_CALENDAR_REDIRECT_URI = (
        "https://app.example.test/api/v1/google-calendar/callback/"
    )
    settings.TIME_ZONE = "Europe/Madrid"


CONFIGURED = pytest.mark.usefixtures("configured")


def _answer(status=200, body=None):
    response = mock.Mock()
    response.status_code = status
    response.ok = 200 <= status < 300
    response.json.return_value = body if body is not None else {}
    return response


@pytest.fixture
def http():
    with mock.patch.object(gc.requests, "request") as request:
        yield request


def _sent(http, index=-1):
    """``(method, url, kwargs)`` of a call made."""
    args, kwargs = http.call_args_list[index]
    return args[0], args[1], kwargs


FIELDS_DAY = {
    "uid": "BK0001@oiueei",
    "summary": "Drill → Lele",
    "description": "Loan — Return by 19/09/2026",
    "location": "Ateneu",
    "all_day": True,
    "start": datetime.date(2026, 9, 12),
    "end": datetime.date(2026, 9, 19),
    "cancelled": False,
}
FIELDS_HOUR = {
    **FIELDS_DAY,
    "location": "",
    "all_day": False,
    "start": datetime.datetime(2026, 9, 11, 15, 0, tzinfo=datetime.timezone.utc),
    "end": datetime.datetime(2026, 9, 11, 19, 0, tzinfo=datetime.timezone.utc),
    "cancelled": True,
}


class TestTheSwitch:
    @pytest.mark.parametrize(
        "client_id, secret", [("", ""), ("client-id", ""), ("", "client-secret")]
    )
    def test_without_both_variables_the_feature_is_off(self, client_id, secret):
        with override_settings(
            GOOGLE_CALENDAR_CLIENT_ID=client_id, GOOGLE_CALENDAR_CLIENT_SECRET=secret
        ):
            assert gc.google_calendar_enabled() is False

    @CONFIGURED
    def test_with_both_it_is_on(self):
        assert gc.google_calendar_enabled() is True


@CONFIGURED
class TestOAuth:
    def test_the_consent_url_asks_offline_for_the_one_permission(self):
        url = urlparse(gc.auth_url("signed-state"))
        query = {k: v[0] for k, v in parse_qs(url.query).items()}

        assert f"{url.scheme}://{url.netloc}{url.path}" == gc.AUTH_URL
        assert query["scope"] == "https://www.googleapis.com/auth/calendar.app.created"
        assert query["access_type"] == "offline"
        assert query["prompt"] == "consent"
        # The authorization-code flow (a token in the URL would never reach the server),
        # and only this one permission, never one granted to the client before.
        assert query["response_type"] == "code"
        assert query["include_granted_scopes"] == "false"
        assert query["client_id"] == "client-id"
        assert query["redirect_uri"] == (
            "https://app.example.test/api/v1/google-calendar/callback/"
        )
        assert query["state"] == "signed-state"

    def test_exchanging_the_code_uses_the_same_redirect_uri(self, http):
        http.return_value = _answer(body={"refresh_token": "r1", "access_token": "a1"})

        tokens = gc.exchange_code("the-code")

        method, url, kwargs = _sent(http)
        assert (method, url) == ("POST", gc.TOKEN_URL)
        assert kwargs["data"] == {
            "code": "the-code",
            "client_id": "client-id",
            "client_secret": "client-secret",
            "redirect_uri": "https://app.example.test/api/v1/google-calendar/callback/",
            "grant_type": "authorization_code",
        }
        assert kwargs["timeout"] == 10
        assert tokens == {"refresh_token": "r1", "access_token": "a1"}

    def test_an_answer_without_a_refresh_token_is_refused(self, http):
        http.return_value = _answer(body={"access_token": "a1"})

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.exchange_code("the-code")
        assert caught.value.retryable is False

    def test_refreshing_asks_for_an_access_token(self, http):
        http.return_value = _answer(body={"access_token": "a2"})

        assert gc.access_token("r1") == "a2"
        method, url, kwargs = _sent(http)
        assert (method, url) == ("POST", gc.TOKEN_URL)
        assert kwargs["data"] == {
            "refresh_token": "r1",
            "client_id": "client-id",
            "client_secret": "client-secret",
            "grant_type": "refresh_token",
        }

    def test_an_answer_without_an_access_token_is_worth_retrying(self, http):
        """A 200 with no token is Google answering badly, not refusing the grant: the
        link must stay connected and the next pass try again."""
        http.return_value = _answer(body={"token_type": "Bearer"})

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.access_token("r1")
        assert caught.value.retryable is True
        assert caught.value.reason == ""

    def test_invalid_grant_is_not_retried(self, http):
        http.return_value = _answer(400, {"error": "invalid_grant"})

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.access_token("revoked")
        assert caught.value.retryable is False
        assert caught.value.reason == "invalid_grant"

    def test_revoking_posts_the_token(self, http):
        http.return_value = _answer()

        gc.revoke("r1")

        method, url, kwargs = _sent(http)
        assert (method, url, kwargs["data"]) == ("POST", gc.REVOKE_URL, {"token": "r1"})


@CONFIGURED
class TestWhatIsWorthRetrying:
    @pytest.mark.parametrize("status", [500, 502, 503, 429])
    def test_a_busy_or_broken_google_is_retried(self, http, status):
        http.return_value = _answer(status)

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.create_calendar("token", "OIUEEI · Shed")
        assert caught.value.retryable is True

    @pytest.mark.parametrize("failure", [requests.Timeout, requests.ConnectionError])
    def test_no_answer_at_all_is_retried(self, http, failure):
        http.side_effect = failure("slow")

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.access_token("r1")
        assert caught.value.retryable is True

    def test_an_error_page_that_is_not_json_still_says_what_google_answered(self, http):
        page = _answer(502)
        page.json.side_effect = ValueError("Expecting value: <html>Bad Gateway</html>")
        http.return_value = page

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.create_calendar("token", "OIUEEI · Shed")
        assert caught.value.status == 502
        assert caught.value.reason == ""
        assert caught.value.retryable is True

    def test_a_refusal_is_not(self, http):
        http.return_value = _answer(403, {"error": {"status": "PERMISSION_DENIED"}})

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.create_calendar("token", "OIUEEI · Shed")
        assert caught.value.retryable is False
        assert caught.value.reason == "PERMISSION_DENIED"


@CONFIGURED
class TestCalendarAndEvents:
    def test_a_calendar_is_created_in_the_deployments_zone(self, http):
        http.return_value = _answer(body={"id": "cal@group.calendar.google.com"})

        assert gc.create_calendar("token", "OIUEEI · Shed") == "cal@group.calendar.google.com"
        method, url, kwargs = _sent(http)
        assert (method, url) == ("POST", f"{gc.CALENDAR_API}/calendars")
        assert kwargs["json"] == {"summary": "OIUEEI · Shed", "timeZone": "Europe/Madrid"}
        assert kwargs["headers"] == {"Authorization": "Bearer token"}

    def test_an_all_day_event_is_inserted_with_dates(self, http):
        http.return_value = _answer()

        gc.put_event("token", "cal", "evt1", FIELDS_DAY)

        method, url, kwargs = _sent(http)
        assert (method, url) == ("POST", f"{gc.CALENDAR_API}/calendars/cal/events")
        assert kwargs["headers"] == {"Authorization": "Bearer token"}
        assert kwargs["json"] == {
            "id": "evt1",
            "summary": "Drill → Lele",
            "description": "Loan — Return by 19/09/2026",
            "location": "Ateneu",
            "start": {"date": "2026-09-12"},
            "end": {"date": "2026-09-19"},
            "status": "confirmed",
        }

    def test_an_hourly_cancelled_event_goes_in_utc_and_cancelled(self, http):
        http.return_value = _answer()

        gc.put_event("token", "cal", "evt1", FIELDS_HOUR)

        body = _sent(http)[2]["json"]
        assert body["start"] == {"dateTime": "2026-09-11T15:00:00Z"}
        assert body["end"] == {"dateTime": "2026-09-11T19:00:00Z"}
        assert body["status"] == "cancelled"
        assert "location" not in body

    def test_an_event_google_already_has_is_updated(self, http):
        http.side_effect = [_answer(409, {"error": {"status": "ALREADY_EXISTS"}}), _answer()]

        gc.put_event("token", "cal", "evt1", FIELDS_DAY)

        assert http.call_count == 2
        method, url, kwargs = _sent(http)
        assert (method, url) == ("PUT", f"{gc.CALENDAR_API}/calendars/cal/events/evt1")
        assert kwargs["json"]["id"] == "evt1"

    def test_a_changed_or_cancelled_booking_is_put_over_the_event_with_the_same_body(self, http):
        http.side_effect = [_answer(409, {"error": {"status": "ALREADY_EXISTS"}}), _answer()]

        gc.put_event("token", "cal", "evt1", FIELDS_HOUR)

        (post_method, post_url, post_kwargs) = _sent(http, 0)
        (put_method, put_url, put_kwargs) = _sent(http, 1)
        assert (post_method, post_url) == ("POST", f"{gc.CALENDAR_API}/calendars/cal/events")
        assert (put_method, put_url) == ("PUT", f"{gc.CALENDAR_API}/calendars/cal/events/evt1")
        assert put_kwargs["json"] == post_kwargs["json"]
        assert put_kwargs["json"]["status"] == "cancelled"
        assert put_kwargs["headers"] == {"Authorization": "Bearer token"}

    def test_inserting_into_a_calendar_google_no_longer_has_fails_without_an_update(self, http):
        http.return_value = _answer(404, {"error": {"status": "NOT_FOUND"}})

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.put_event("token", "cal", "evt1", FIELDS_DAY)

        assert caught.value.status == 404
        assert caught.value.retryable is False
        assert http.call_count == 1
        assert _sent(http)[0] == "POST"

    def test_inserting_against_a_broken_google_fails_and_is_worth_retrying(self, http):
        http.return_value = _answer(500)

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.put_event("token", "cal", "evt1", FIELDS_DAY)

        assert caught.value.retryable is True
        assert http.call_count == 1

    def test_a_calendar_google_still_has_exists(self, http):
        http.return_value = _answer(body={"id": "cal"})

        assert gc.calendar_exists("token", "cal") is True
        method, url, kwargs = _sent(http)
        assert (method, url) == ("GET", f"{gc.CALENDAR_API}/calendars/cal")
        assert kwargs["headers"] == {"Authorization": "Bearer token"}

    def test_a_calendar_google_no_longer_has_does_not(self, http):
        http.return_value = _answer(404, {"error": {"status": "NOT_FOUND"}})

        assert gc.calendar_exists("token", "cal") is False

    @pytest.mark.parametrize(
        "failure",
        [_answer(500), _answer(503), requests.Timeout("slow"), requests.ConnectionError("down")],
    )
    def test_a_google_that_cannot_answer_is_not_taken_for_a_deleted_calendar(self, http, failure):
        if isinstance(failure, Exception):
            http.side_effect = failure
        else:
            http.return_value = failure

        with pytest.raises(gc.GoogleCalendarError) as caught:
            gc.calendar_exists("token", "cal")
        assert caught.value.retryable is True

    @pytest.mark.parametrize("status", [404, 410])
    def test_deleting_an_event_google_no_longer_has_is_done(self, http, status):
        http.return_value = _answer(status)

        gc.delete_event("token", "cal", "evt1")

        method, url, kwargs = _sent(http)
        assert (method, url) == ("DELETE", f"{gc.CALENDAR_API}/calendars/cal/events/evt1")
        assert kwargs["headers"] == {"Authorization": "Bearer token"}

    def test_deleting_against_a_broken_google_still_fails(self, http):
        http.return_value = _answer(503)

        with pytest.raises(gc.GoogleCalendarError):
            gc.delete_event("token", "cal", "evt1")

    def test_the_event_id_is_stable_and_in_googles_alphabet(self):
        first = gc.event_id("LINK01", "BK0001")

        assert first == gc.event_id("LINK01", "BK0001")
        assert first != gc.event_id("LINK01", "BK0002")
        assert set(first) <= set("0123456789abcdefghijklmnopqrstuv")


@pytest.mark.django_db
def test_a_links_refresh_token_is_never_readable_in_the_database():
    owner = User.objects.create(code="GCOWN1", email="owner@your-domain.test")
    shed = Collection.objects.create(
        code="GCSHD1", owner=owner, headline="Shed", kind=Collection.Kind.SHED
    )
    link = GoogleCalendarLink(collection=shed, user=owner, calendar_id="cal")
    link.keep_refresh_token("1//secret-refresh")
    link.save()

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT refresh_token FROM google_calendar_links WHERE code = %s", [link.code]
        )
        (stored,) = cursor.fetchone()
    assert "secret-refresh" not in stored
    assert GoogleCalendarLink.objects.get(pk=link.pk).opened_refresh_token() == (
        "1//secret-refresh"
    )
