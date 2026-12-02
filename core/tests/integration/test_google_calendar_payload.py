"""What the collection's page and a thing's page are told about Google Calendar.

`google_calendar_enabled` is the deployment's switch (its own Google client set), so
the curators' menu offers the entry only where it exists; `google_calendar_connected`
says whether *the reader* connected theirs, so the entry reads "Google Calendar"
rather than "Connect…". Nobody but a curator is ever told they are connected, and with
the feature off nothing is asked of the database.
"""

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, Thing
from core.models.google_calendar import GoogleCalendarLink

pytestmark = pytest.mark.django_db


def _as(api_client, who):
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(who).access_token}")
    return api_client


@pytest.fixture
def shed(user, user2):
    shed = Collection.objects.create(
        code="GPSHD1",
        owner=user,
        headline="Shed",
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
    )
    shed.invites.add(user2)
    room = Thing.objects.create(code="GPTHG1", type="RESERVE_THING", owner=user, headline="Room")
    shed.things.add(room)
    return shed


@pytest.fixture
def connected(shed, user):
    link = GoogleCalendarLink(collection=shed, user=user, calendar_id="cal")
    link.keep_refresh_token("refresh")
    link.save()
    return link


@pytest.fixture
def configured(settings):
    settings.GOOGLE_CALENDAR_CLIENT_ID = "client-id"
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret"


def _collection(client, shed):
    return client.get(f"/api/v1/collections/{shed.code}/").data


def _menu(client, shed):
    return client.get(f"/api/v1/things/GPTHG1/?collection={shed.code}").data["collection_menu"]


@pytest.mark.usefixtures("configured")
class TestConfigured:
    def test_a_curator_who_connected_is_told_so_on_both_pages(
        self, api_client, shed, user, connected
    ):
        client = _as(api_client, user)

        for payload in (_collection(client, shed), _menu(client, shed)):
            assert payload["google_calendar_enabled"] is True
            assert payload["google_calendar_connected"] is True

    def test_a_curator_who_did_not_is_offered_to_connect(self, api_client, shed, user):
        assert _collection(_as(api_client, user), shed)["google_calendar_connected"] is False

    def test_a_member_is_never_told_of_a_curators_link(self, api_client, shed, user2, connected):
        client = _as(api_client, user2)

        assert _collection(client, shed)["google_calendar_connected"] is False
        assert _menu(client, shed)["google_calendar_connected"] is False


def test_with_the_feature_off_the_pages_are_told_so_and_nothing_is_asked(
    api_client, shed, user, connected
):
    client = _as(api_client, user)
    with CaptureQueriesContext(connection) as queries:
        payload = _collection(client, shed)

    assert payload["google_calendar_enabled"] is False
    assert payload["google_calendar_connected"] is False
    assert not any("google_calendar_links" in q["sql"] for q in queries.captured_queries)
