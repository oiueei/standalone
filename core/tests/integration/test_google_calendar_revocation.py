"""Deleting a Google Calendar link revokes its token, whichever way the link goes.

The two explicit paths (disconnecting, and the sync dropping a link whose person no
longer runs the collection) are pinned in the views and sync tests. These are the
cascades, where nobody calls anything: the curator's account is erased, or the
collection is deleted. Google is replaced by ``revoke`` mocked.
"""

import logging
from unittest import mock

import pytest
from django.db import transaction
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, User
from core.models.google_calendar import GoogleCalendarLink
from core.services import google_calendar_revocation
from core.services import google_calendar_service as gc
from core.services.account_service import delete_account

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def configured(settings):
    settings.GOOGLE_CALENDAR_CLIENT_ID = "client-id"
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret"


@pytest.fixture
def revoke():
    with mock.patch.object(gc, "revoke") as revoke:
        yield revoke


@pytest.fixture
def team():
    lala = User.objects.create(code="GRLAL1", email="lala@your-domain.test", name="Lala")
    lele = User.objects.create(code="GRLEL1", email="lele@your-domain.test", name="Lele")
    shed = Collection.objects.create(
        code="GRSHD1",
        owner=lala,
        headline="The shed",
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
    )
    shed.invites.add(lele)
    shed.co_owners.add(lele)
    return shed, lala, lele


def _link(collection, user, token):
    link = GoogleCalendarLink(collection=collection, user=user, calendar_id=f"cal-{user.code}")
    link.keep_refresh_token(token)
    link.save()
    return link


def _client_of(api_client, user):
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return api_client


def test_erasing_the_curators_account_revokes_their_token(
    team, revoke, django_capture_on_commit_callbacks
):
    shed, _lala, lele = team
    _link(shed, lele, "lele-refresh")

    with django_capture_on_commit_callbacks(execute=True):
        delete_account(lele)

    revoke.assert_called_once_with("lele-refresh")
    assert not GoogleCalendarLink.objects.exists()


def test_deleting_the_collection_revokes_every_connected_curators_token(
    team, revoke, api_client, django_capture_on_commit_callbacks
):
    shed, lala, lele = team
    _link(shed, lala, "lala-refresh")
    _link(shed, lele, "lele-refresh")

    with django_capture_on_commit_callbacks(execute=True):
        response = _client_of(api_client, lala).delete(f"/api/v1/collections/{shed.code}/")

    assert response.status_code == 204
    assert sorted(call.args[0] for call in revoke.call_args_list) == [
        "lala-refresh",
        "lele-refresh",
    ]
    assert not GoogleCalendarLink.objects.exists()


def test_nothing_is_revoked_before_the_delete_commits(
    team, revoke, django_capture_on_commit_callbacks
):
    shed, _lala, lele = team
    _link(shed, lele, "lele-refresh")

    with django_capture_on_commit_callbacks(execute=True):
        with pytest.raises(RuntimeError), transaction.atomic():
            User.objects.filter(pk=lele.pk).delete()
            raise RuntimeError("the erasure failed half way")

    revoke.assert_not_called()
    assert GoogleCalendarLink.objects.filter(user=lele).exists()


def test_with_google_switched_off_nothing_is_asked_of_google(
    team, revoke, settings, django_capture_on_commit_callbacks
):
    shed, _lala, lele = team
    _link(shed, lele, "lele-refresh")
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = ""

    with django_capture_on_commit_callbacks(execute=True):
        delete_account(lele)

    revoke.assert_not_called()
    assert not GoogleCalendarLink.objects.exists()


def test_a_token_that_cannot_be_opened_is_not_sent_to_google(
    team, revoke, django_capture_on_commit_callbacks
):
    shed, _lala, lele = team
    link = _link(shed, lele, "lele-refresh")
    GoogleCalendarLink.objects.filter(pk=link.pk).update(refresh_token="not-a-sealed-token")

    with django_capture_on_commit_callbacks(execute=True):
        delete_account(lele)

    revoke.assert_not_called()
    assert not GoogleCalendarLink.objects.exists()


@pytest.mark.parametrize(
    "failure",
    [gc.GoogleCalendarError("down", retryable=True), ConnectionError("no route")],
)
def test_a_failed_revoke_stops_nothing_and_logs_the_link_not_the_token(
    team, revoke, caplog, failure, django_capture_on_commit_callbacks
):
    shed, _lala, lele = team
    link = _link(shed, lele, "lele-refresh")
    revoke.side_effect = failure

    with (
        caplog.at_level(logging.INFO, logger=google_calendar_revocation.__name__),
        django_capture_on_commit_callbacks(execute=True),
    ):
        delete_account(lele)

    revoke.assert_called_once_with("lele-refresh")
    assert not User.objects.filter(pk=lele.pk).exists()
    assert link.code in caplog.text
    assert "lele-refresh" not in caplog.text


def test_in_production_one_thread_revokes_the_whole_batch(
    team, revoke, settings, api_client, django_capture_on_commit_callbacks
):
    """A collection may take several links with it, each revocation waiting on Google:
    the request starts one daemon thread for all of them and does not wait."""
    shed, lala, lele = team
    _link(shed, lala, "lala-refresh")
    _link(shed, lele, "lele-refresh")
    settings.EMAIL_SEND_ASYNC = True
    started = []

    class HeldThread:
        def __init__(self, target, daemon):
            assert daemon is True
            self.target = target
            started.append(self)

        def start(self):
            pass

    with (
        mock.patch.object(google_calendar_revocation.threading, "Thread", HeldThread),
        django_capture_on_commit_callbacks(execute=True),
    ):
        _client_of(api_client, lala).delete(f"/api/v1/collections/{shed.code}/")

    assert len(started) == 1
    revoke.assert_not_called()
    started[0].target()
    assert sorted(call.args[0] for call in revoke.call_args_list) == [
        "lala-refresh",
        "lele-refresh",
    ]
