"""`COLLECTION_JOINS_ALARM` — a tripwire on a collection's joins in one day.

`COLLECTION_JOINS_PER_DAY` stops abuse but also stops a group that grows all at
once, so an operator may want it high or unset. The alarm is what lets them do
that and still notice: it emails the superusers once per collection and day when
the joins counted reach the threshold, changes nothing, and never tells the owner.
These tests pin each of those promises.
"""

from datetime import UTC, datetime
from unittest.mock import patch

import pytest
import time_machine
from django.core import mail
from django.core.cache import caches
from django.test import override_settings

from core.models import RSVP, Collection, User
from core.services.join_quota import consume_join_quota

URL = "/api/v1/auth/join/"

# RATELIMIT_ENABLE is off in the test settings and the quota follows it, so switch
# it on with a local-memory cache, as the cap's own tests do.
ON = {
    "RATELIMIT_ENABLE": True,
    "COLLECTION_JOINS_ALARM": 3,
    "CACHES": {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "join-alarm-test",
        }
    },
}


def _empty_the_counters():
    with override_settings(**ON):
        caches["default"].clear()


@pytest.fixture(autouse=True)
def _clean_cache(db):
    # The local-memory cache outlives a test, so the day's counts are emptied on both sides.
    _empty_the_counters()
    yield
    _empty_the_counters()


@pytest.fixture
def alarm_on():
    with override_settings(**ON):
        yield


@pytest.fixture
def operator(db):
    return User.objects.create(code="OPERA1", email="lulu@your-domain.test", is_superuser=True)


def _alarms():
    return [m for m in mail.outbox if "joins today" in m.subject]


def _join(client, collection, email):
    return client.post(URL, {"email": email, "collection_code": collection.code}, format="json")


@pytest.mark.usefixtures("still_clock", "alarm_on")
class TestTheAlarmFiresAtTheThreshold:
    def test_it_stays_quiet_below_the_threshold(self, public_collection, operator):
        for _ in range(2):
            consume_join_quota(public_collection.code)

        assert _alarms() == []

    def test_it_mails_the_operator_on_reaching_it(self, public_collection, operator):
        for _ in range(3):
            consume_join_quota(public_collection.code)

        sent = _alarms()
        assert len(sent) == 1
        assert sent[0].to == [operator.email]
        assert (
            sent[0].subject == f"[OIUEEI] Collection {public_collection.code} passed 3 joins today"
        )

    def test_it_mails_once_a_day_however_many_more_come(self, public_collection, operator):
        for _ in range(8):
            consume_join_quota(public_collection.code)

        assert len(_alarms()) == 1

    def test_it_mails_again_the_next_day(self, public_collection, operator):
        for _ in range(3):
            consume_join_quota(public_collection.code)

        with time_machine.travel(datetime(2026, 10, 27, 9, 0, tzinfo=UTC), tick=False):
            for _ in range(3):
                consume_join_quota(public_collection.code)

        assert len(_alarms()) == 2

    def test_one_collection_does_not_spend_the_alarm_of_another(
        self, public_collection, user, operator
    ):
        other = Collection.objects.create(
            code="OTHERC", owner=user, headline="B", visibility=Collection.Visibility.PUBLIC
        )
        for _ in range(3):
            consume_join_quota(public_collection.code)
        for _ in range(3):
            consume_join_quota(other.code)

        assert [m.subject for m in _alarms()] == [
            "[OIUEEI] Collection PUBCOL passed 3 joins today",
            "[OIUEEI] Collection OTHERC passed 3 joins today",
        ]

    def test_a_count_already_past_the_line_still_alarms(self, public_collection, operator):
        """The counter is not atomic, so two joins can step over `==` together."""
        from core.services.join_quota import _join_quota_key

        caches["default"].set(_join_quota_key(public_collection.code), 5, 60)

        consume_join_quota(public_collection.code)

        assert len(_alarms()) == 1

    def test_the_owner_is_never_told(self, public_collection, operator):
        for _ in range(3):
            consume_join_quota(public_collection.code)

        assert public_collection.owner.email not in [a for m in mail.outbox for a in m.to]

    def test_a_failing_send_does_not_break_the_join(self, api_client, public_collection, operator):
        with patch(
            "core.services.email_service.send_collection_joins_alarm",
            side_effect=RuntimeError("smtp down"),
        ):
            responses = [
                _join(api_client, public_collection, f"lala{i}@your-domain.test") for i in range(3)
            ]

        assert [r.status_code for r in responses] == [200, 200, 200]
        assert RSVP.objects.filter(target_code=public_collection.code).count() == 3

    def test_someone_already_inside_adds_nothing(self, api_client, public_collection, operator):
        member = User.objects.create(code="MEMBR1", email="lulu3@your-domain.test")
        public_collection.invites.add(member)

        for _ in range(5):
            _join(api_client, public_collection, member.email)

        assert _alarms() == []

    def test_joins_by_post_to_the_door_are_what_it_counts(
        self, api_client, public_collection, operator
    ):
        for i in range(3):
            _join(api_client, public_collection, f"lele{i}@your-domain.test")

        assert len(_alarms()) == 1


@pytest.mark.usefixtures("still_clock")
class TestTheAlarmIsIndependentOfTheCap:
    @override_settings(**ON, COLLECTION_JOINS_PER_DAY=0)
    def test_it_fires_with_no_cap_at_all(self, public_collection, operator):
        for _ in range(3):
            consume_join_quota(public_collection.code)

        assert len(_alarms()) == 1

    @override_settings(**ON, COLLECTION_JOINS_PER_DAY=1000)
    def test_it_fires_well_below_a_high_cap_and_blocks_nothing(
        self, api_client, public_collection, operator
    ):
        for i in range(3):
            assert (
                _join(api_client, public_collection, f"lili{i}@your-domain.test").status_code == 200
            )

        assert len(_alarms()) == 1
        assert RSVP.objects.filter(target_code=public_collection.code).count() == 3

    @override_settings(**{**ON, "COLLECTION_JOINS_ALARM": 0}, COLLECTION_JOINS_PER_DAY=0)
    def test_with_both_off_nothing_is_counted_or_sent(self, public_collection, operator):
        from core.services.join_quota import _join_quota_key

        for _ in range(5):
            consume_join_quota(public_collection.code)

        assert caches["default"].get(_join_quota_key(public_collection.code)) is None
        assert _alarms() == []

    @override_settings(**{**ON, "COLLECTION_JOINS_ALARM": 0}, COLLECTION_JOINS_PER_DAY=2)
    def test_the_cap_alone_still_counts_and_sends_no_alarm(self, public_collection, operator):
        from core.services.join_quota import join_quota_exhausted

        for _ in range(2):
            consume_join_quota(public_collection.code)

        assert join_quota_exhausted(public_collection.code)
        assert _alarms() == []

    @override_settings(**{**ON, "RATELIMIT_ENABLE": False}, COLLECTION_JOINS_PER_DAY=0)
    def test_switching_rate_limiting_off_switches_it_off(self, public_collection, operator):
        for _ in range(5):
            consume_join_quota(public_collection.code)

        assert _alarms() == []

    @override_settings(**ON, COLLECTION_JOINS_PER_DAY=2)
    def test_a_cap_that_bites_does_not_change_whether_the_cap_refuses(
        self, public_collection, operator
    ):
        from core.services.join_quota import join_quota_exhausted

        consume_join_quota(public_collection.code)
        assert not join_quota_exhausted(public_collection.code)
        consume_join_quota(public_collection.code)
        assert join_quota_exhausted(public_collection.code)


@pytest.mark.usefixtures("still_clock", "alarm_on")
class TestWhatTheEmailSays:
    def _crossed(self, collection):
        for _ in range(3):
            consume_join_quota(collection.code)
        return _alarms()[0]

    def test_it_names_the_collection_the_count_the_threshold_and_the_owner(
        self, public_collection, operator
    ):
        message = self._crossed(public_collection)

        body = message.body
        assert "Collection: Public Collection (PUBCOL)" in body
        assert "Joins today: 3" in body
        assert "Alarm threshold: 3" in body
        assert f"Owner: {public_collection.owner.display_name} (" in body
        assert public_collection.owner.email in body

    @override_settings(COLLECTION_JOINS_PER_DAY=0)
    def test_it_says_there_is_no_cap_when_there_is_none(self, public_collection, operator):
        assert "Daily cap: none" in self._crossed(public_collection).body

    @override_settings(COLLECTION_JOINS_PER_DAY=50)
    def test_it_gives_the_cap_when_there_is_one(self, public_collection, operator):
        assert "Daily cap: 50" in self._crossed(public_collection).body

    def test_it_says_nothing_was_blocked_and_what_can_be_done(self, public_collection, operator):
        message = self._crossed(public_collection)

        for half in (message.body, message.alternatives[0][0]):
            assert "nothing has been blocked" in half
            assert "share link" in half
            assert "close the collection" in half
            assert "COLLECTION_JOINS_PER_DAY" in half

    def test_it_counts_requests_and_never_says_members(self, public_collection, operator):
        message = self._crossed(public_collection)

        assert "members" not in message.body.lower()
        assert "members" not in message.alternatives[0][0].lower()
        assert "not people who have joined" in message.body

    def test_with_no_superuser_it_goes_to_the_contact_address(
        self, public_collection, monkeypatch, settings
    ):
        monkeypatch.setenv("CONTACT_EMAIL", "contact@your-domain.test")

        for _ in range(3):
            consume_join_quota(public_collection.code)

        assert _alarms()[0].to == ["contact@your-domain.test"]
