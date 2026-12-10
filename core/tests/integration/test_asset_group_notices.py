"""A shared thing's bookings are told to the whole group.

A booking of the van takes the stretch from everyone in the pool, so everyone with a
seat hears of it — the team as part of the group, in place of the team's own notice —
except whoever made the change. Giving a booking up tells the group once, as a new
booking of the one who asked; a request to give one up stays between the two.

The clock stands at Wednesday 6 January 2027, 12:00 for every test.
"""

from datetime import datetime, timedelta

import pytest
import time_machine
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User
from core.models.notification import InAppNotification

pytestmark = pytest.mark.django_db

NOW = "2027-01-06 12:00:00+00:00"
REQUEST_URL = "/api/v1/things/{}/request/"
CANCEL_URL = "/api/v1/bookings/{}/cancel/"
Type = InAppNotification.Type


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel(NOW, tick=False):
        yield


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


def _person(code, name):
    return User.objects.create(code=code, email=f"{name.lower()}@your-domain.test", name=name)


@pytest.fixture
def group(user, user2):
    """Lala (``user``, founder), Lulu (co-curator), Lele (``user2``) and Lili (members),
    and a van booked by the hour."""
    lulu, lili = _person("LULU01", "Lulu"), _person("LILI01", "Lili")
    pool = Collection.objects.create(
        code="POOL01",
        owner=user,
        headline="Shared things",
        kind=Collection.Kind.POOL,
        allowed_thing_types=["ASSET_THING"],
    )
    pool.invites.add(user2, lili, lulu)
    pool.co_owners.add(lulu)
    van = Thing.objects.create(
        code="VAN001",
        type=Thing.Type.ASSET_THING,
        owner=user,
        headline="Van",
        asset_unit=Thing.AssetUnit.HOUR,
        asset_min=60,
        asset_max=1440,
        asset_notice_hours=2,
        asset_horizon_days=60,
    )
    pool.things.add(van)
    return {"pool": pool, "van": van, "owner": user, "co": lulu, "lele": user2, "lili": lili}


def _book(user, thing, start="2027-01-08T10:00", end="2027-01-08T12:00", note=""):
    return _client(user).post(
        REQUEST_URL.format(thing.code), {"start": start, "end": end, "note": note}, format="json"
    )


def _held(group, who, start=datetime(2027, 1, 8, 10), end=datetime(2027, 1, 8, 12)):
    return BookingPeriod.objects.create(
        thing_code=group["van"],
        thing_type=group["van"].type,
        requester_code=who,
        requester_email=who.email,
        owner_code=group["owner"],
        start_date=start.date(),
        end_date=end.date() + timedelta(days=1),
        start_time=start.time(),
        end_time=end.time(),
        status=BookingPeriod.Status.ACCEPTED,
    )


def _got(kind):
    return {n.user_id for n in InAppNotification.objects.filter(type=kind)}


def _all_codes(group, *keys):
    return {group[k].code for k in keys}


class TestANewBooking:
    def test_the_rest_of_the_group_is_told_in_the_inbox_and_by_email(
        self, group, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            res = _book(group["lele"], group["van"])

        assert res.status_code == 201, res.data
        assert _got(Type.ASSET_BOOKED) == _all_codes(group, "owner", "co", "lili")
        sent = {m.to[0]: m for m in mail.outbox}
        assert set(sent) == {
            u.email for u in (group["owner"], group["co"], group["lili"], group["lele"])
        }

    def test_whoever_booked_gets_only_their_own_confirmation(
        self, group, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        assert group["lele"].code not in _got(Type.ASSET_BOOKED)
        theirs = [m for m in mail.outbox if m.to == [group["lele"].email]]
        assert len(theirs) == 1
        assert "confirmed" in theirs[0].subject.lower() or "booked" in theirs[0].subject.lower()

    def test_the_owner_gets_one_notice_not_the_teams_as_well(
        self, group, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        assert InAppNotification.objects.filter(user=group["owner"]).count() == 1
        assert not InAppNotification.objects.filter(type=Type.RESERVATION_MADE).exists()
        assert len([m for m in mail.outbox if m.to == [group["owner"].email]]) == 1

    def test_the_email_names_the_thing_and_the_person_and_links_the_thing_never_the_note(
        self, group, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"], note="Moving house, call me on 600123456")

        notice = next(m for m in mail.outbox if m.to == [group["lili"].email])
        assert group["lele"].name in notice.subject and "Van" in notice.subject
        assert "/things/VAN001" in notice.body
        assert "Moving house" not in notice.body and "600123456" not in notice.body
        assert "Moving house" not in str(notice.alternatives)
        payload = InAppNotification.objects.get(user=group["lili"], type=Type.ASSET_BOOKED).payload
        assert "Moving house" not in str(payload) and "note" not in payload

    def test_each_reader_gets_it_in_their_own_language(
        self, group, django_capture_on_commit_callbacks
    ):
        User.objects.filter(pk=group["lili"].pk).update(language="es")
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        in_spanish = next(m for m in mail.outbox if m.to == [group["lili"].email])
        in_english = next(m for m in mail.outbox if m.to == [group["co"].email])
        assert "ha reservado" in in_spanish.subject
        assert "booked" in in_english.subject

    def test_a_member_who_turned_activity_emails_off_still_has_the_inbox_notice(
        self, group, django_capture_on_commit_callbacks
    ):
        User.objects.filter(pk=group["lili"].pk).update(notify_activity=False)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        assert group["lili"].code in _got(Type.ASSET_BOOKED)
        assert group["lili"].email not in {m.to[0] for m in mail.outbox}

    def test_the_emails_leave_only_when_the_transaction_commits(self, group):
        mail.outbox.clear()

        _book(group["lele"], group["van"])  # no callback executed: the commit never came

        assert group["lili"].email not in {m.to[0] for m in mail.outbox}
        assert group["lili"].code in _got(Type.ASSET_BOOKED)

    def test_the_cost_does_not_grow_with_the_size_of_the_group(
        self, group, django_capture_on_commit_callbacks
    ):
        def booking_queries(start, end):
            with CaptureQueriesContext(connection) as ctx:
                with django_capture_on_commit_callbacks(execute=True):
                    assert _book(group["lele"], group["van"], start, end).status_code == 201
            return len(ctx)

        booking_queries("2027-01-07T10:00", "2027-01-07T11:00")  # the first of a day costs more
        small = booking_queries("2027-01-08T10:00", "2027-01-08T11:00")
        for i in range(10):
            group["pool"].invites.add(_person(f"EXT{i:03d}", f"Ext{i}"))
        large = booking_queries("2027-01-09T10:00", "2027-01-09T11:00")

        assert large == small

    def test_a_shed_is_told_as_before(self, group, django_capture_on_commit_callbacks):
        shed = Collection.objects.create(
            code="SHED01",
            owner=group["owner"],
            headline="Shed",
            status="ACTIVE",
            kind=Collection.Kind.SHED,
            allowed_thing_types=["RESERVE_THING"],
            reservation_max_days=3,
        )
        shed.invites.add(group["lele"], group["lili"])
        space = Thing.objects.create(
            code="LATH01", type=Thing.Type.RESERVE_THING, owner=group["owner"], headline="Lathe"
        )
        shed.things.add(space)

        with django_capture_on_commit_callbacks(execute=True):
            res = _client(group["lele"]).post(
                REQUEST_URL.format(space.code),
                {"start_date": "2027-01-11", "duration_days": 1, "collection_code": shed.code},
                format="json",
            )

        assert res.status_code == 201, res.data
        assert _got(Type.RESERVATION_MADE) == {group["owner"].code}
        assert not InAppNotification.objects.filter(type=Type.ASSET_BOOKED).exists()


class TestACancelledBooking:
    def test_the_rest_of_the_group_is_told_when_the_holder_cancels(
        self, group, django_capture_on_commit_callbacks
    ):
        booking = _held(group, group["lele"])
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            res = _client(group["lele"]).post(CANCEL_URL.format(booking.code))

        assert res.status_code == 200, res.data
        assert _got(Type.ASSET_FREED) == _all_codes(group, "owner", "co", "lili")
        assert not InAppNotification.objects.filter(
            user=group["owner"], type=Type.RESERVATION_CANCELLED
        ).exists()
        notice = next(m for m in mail.outbox if m.to == [group["lili"].email])
        assert "free again" in notice.subject.lower()
        assert "/things/VAN001" in notice.body

    def test_when_the_team_cancels_the_holder_keeps_their_own_notice_not_the_groups(
        self, group, django_capture_on_commit_callbacks
    ):
        booking = _held(group, group["lele"])
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _client(group["owner"]).post(CANCEL_URL.format(booking.code))

        assert group["lele"].code not in _got(Type.ASSET_FREED)
        assert (
            InAppNotification.objects.filter(
                user=group["lele"], type=Type.RESERVATION_CANCELLED
            ).count()
            == 1
        )
        assert len([m for m in mail.outbox if m.to == [group["lele"].email]]) == 1
        assert _got(Type.ASSET_FREED) == _all_codes(group, "co", "lili")
        assert group["owner"].code not in _got(Type.ASSET_FREED)


class TestGivingItUp:
    def _ask(self, group):
        held = _held(group, group["lili"], datetime(2027, 1, 8, 13), datetime(2027, 1, 8, 15))
        res = _book(group["lele"], group["van"], "2027-01-08T13:00", "2027-01-08T15:00")
        assert res.status_code == 201, res.data
        return BookingPeriod.objects.get(code=res.data["booking_code"]), held

    def test_asking_tells_only_the_holder(self, group, django_capture_on_commit_callbacks):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            self._ask(group)

        assert not InAppNotification.objects.filter(
            type__in=[Type.ASSET_BOOKED, Type.ASSET_FREED]
        ).exists()
        assert {m.to[0] for m in mail.outbox} == {group["lili"].email}

    def test_giving_it_up_tells_the_group_once_as_a_new_booking_never_as_cancelled(
        self, group, django_capture_on_commit_callbacks
    ):
        request, _ = self._ask(group)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            res = _client(group["lili"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert res.data["outcome"] == "ceded"
        booked = InAppNotification.objects.filter(type=Type.ASSET_BOOKED)
        assert {n.user_id for n in booked} == _all_codes(group, "owner", "co")
        assert booked.count() == 2
        assert booked.first().payload["requester_name"] == group["lele"].name
        assert not InAppNotification.objects.filter(type=Type.ASSET_FREED).exists()
        group_mail = [m for m in mail.outbox if "booked" in m.subject]
        assert {m.to[0] for m in group_mail} == {group["owner"].email, group["co"].email}

    def test_the_holder_and_the_asker_keep_their_own_notices_only(
        self, group, django_capture_on_commit_callbacks
    ):
        request, _ = self._ask(group)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _client(group["lili"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert len([m for m in mail.outbox if m.to == [group["lili"].email]]) == 1
        assert len([m for m in mail.outbox if m.to == [group["lele"].email]]) == 1
        assert group["lili"].code not in _got(Type.ASSET_BOOKED)
        assert group["lele"].code not in _got(Type.ASSET_BOOKED)

    def test_keeping_it_tells_the_group_nothing(self, group, django_capture_on_commit_callbacks):
        request, _ = self._ask(group)

        with django_capture_on_commit_callbacks(execute=True):
            _client(group["lili"]).post(f"/api/v1/bookings/{request.code}/keep/")

        assert not InAppNotification.objects.filter(
            type__in=[Type.ASSET_BOOKED, Type.ASSET_FREED]
        ).exists()


class TestSilencingThePool:
    """Each booking and each cancellation of a shared thing mails the whole pool; the
    group's own switch (``Collection.digest_muted``, the digest's) stops those emails
    and only those, and every one of them carries the link that flips it."""

    def test_a_member_who_silenced_the_pool_gets_no_email_of_a_booking_but_keeps_the_notice(
        self, group, django_capture_on_commit_callbacks
    ):
        group["pool"].digest_muted.add(group["lili"])
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            assert _book(group["lele"], group["van"]).status_code == 201

        assert group["lili"].code in _got(Type.ASSET_BOOKED)
        sent_to = {m.to[0] for m in mail.outbox}
        assert group["lili"].email not in sent_to
        assert {group["owner"].email, group["co"].email} <= sent_to

    def test_a_member_who_silenced_the_pool_gets_no_email_of_a_cancellation_but_keeps_the_notice(
        self, group, django_capture_on_commit_callbacks
    ):
        held = _held(group, group["lele"])
        group["pool"].digest_muted.add(group["lili"])
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            res = _client(group["lele"]).post(CANCEL_URL.format(held.code))

        assert res.status_code == 200, res.data
        assert group["lili"].code in _got(Type.ASSET_FREED)
        sent_to = {m.to[0] for m in mail.outbox}
        assert group["lili"].email not in sent_to
        assert group["co"].email in sent_to

    def test_every_email_carries_a_one_click_link_to_silence_the_pool_signed_for_its_reader(
        self, group, django_capture_on_commit_callbacks
    ):
        import re

        from core.services.email_service import verify_digest_mute_token

        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        for who in ("owner", "co", "lili"):
            notice = next(m for m in mail.outbox if m.to == [group[who].email])
            assert "Stop this group's emails about its shared things" in notice.body
            token = re.search(r"/digest/mute/([\w:.\-]+)", notice.body).group(1)
            assert verify_digest_mute_token(token) == (group[who].code, group["pool"].code)

    def test_the_link_speaks_the_readers_language(self, group, django_capture_on_commit_callbacks):
        User.objects.filter(pk=group["lili"].pk).update(language="ca")
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        notice = next(m for m in mail.outbox if m.to == [group["lili"].email])
        assert "Deixar de rebre els correus d'aquest grup" in notice.body

    def test_with_everyone_silenced_nothing_is_sent_to_the_group(
        self, group, django_capture_on_commit_callbacks
    ):
        group["pool"].digest_muted.add(group["owner"], group["co"], group["lili"])
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        assert {m.to[0] for m in mail.outbox} == {group["lele"].email}
        assert _got(Type.ASSET_BOOKED) == _all_codes(group, "owner", "co", "lili")

    def test_silencing_costs_one_query_however_many_have_silenced_it(
        self, group, django_capture_on_commit_callbacks
    ):
        def booking_queries(start, end):
            with CaptureQueriesContext(connection) as ctx:
                with django_capture_on_commit_callbacks(execute=True):
                    assert _book(group["lele"], group["van"], start, end).status_code == 201
            return len(ctx)

        booking_queries("2027-01-07T10:00", "2027-01-07T11:00")  # the first of a day costs more
        group["pool"].digest_muted.add(group["lili"])
        few = booking_queries("2027-01-08T10:00", "2027-01-08T11:00")
        for i in range(10):
            extra = _person(f"MUT{i:03d}", f"Mut{i}")
            group["pool"].invites.add(extra)
            group["pool"].digest_muted.add(extra)
        many = booking_queries("2027-01-09T10:00", "2027-01-09T11:00")

        assert many == few


class TestADailyCapOnTheGroupsEmails:
    """Ten bookings an hour are allowed and cancelling has no limit, so one person
    booking and cancelling in a loop mailed every member some twenty times an hour.
    Each person's bookings and cancellations send at most ten emails a day to one
    pool's group; past that the inbox notices are still written."""

    @pytest.fixture(autouse=True)
    def limits_on(self, settings):
        from django.core.cache import cache

        settings.RATELIMIT_ENABLE = True
        cache.clear()
        yield
        cache.clear()

    @staticmethod
    def _tell(group, who, kind=Type.ASSET_BOOKED, thing=None):
        from core.services.booking_service import _tell_the_pool

        thing = thing or group["van"]
        booking = _held(group, who)
        _tell_the_pool(thing, booking, who, kind)

    @staticmethod
    def _spend(group, who, django_capture_on_commit_callbacks, times=10):
        """Ten group emails charged to ``who`` today: bookings and cancellations."""
        for i in range(times):
            kind = Type.ASSET_BOOKED if i % 2 else Type.ASSET_FREED
            with django_capture_on_commit_callbacks(execute=True):
                TestADailyCapOnTheGroupsEmails._tell(group, who, kind)

    def test_the_eleventh_of_a_day_writes_the_notices_but_sends_no_email(
        self, group, django_capture_on_commit_callbacks
    ):
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)
        InAppNotification.objects.all().delete()
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            res = _book(group["lele"], group["van"], "2027-01-09T10:00", "2027-01-09T12:00")
            assert res.status_code == 201, res.data

        assert _got(Type.ASSET_BOOKED) == _all_codes(group, "owner", "co", "lili")
        assert {m.to[0] for m in mail.outbox} == {group["lele"].email}  # their own only

    def test_up_to_the_tenth_every_one_is_sent(self, group, django_capture_on_commit_callbacks):
        mail.outbox.clear()
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)

        assert len([m for m in mail.outbox if m.to == [group["lili"].email]]) == 10

    def test_another_person_in_the_same_pool_still_sends(
        self, group, django_capture_on_commit_callbacks
    ):
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            self._tell(group, group["lili"])

        assert group["co"].email in {m.to[0] for m in mail.outbox}

    def test_the_same_person_in_another_pool_still_sends(
        self, group, django_capture_on_commit_callbacks
    ):
        other = Collection.objects.create(
            code="POOL02",
            owner=group["owner"],
            headline="Other things",
            kind=Collection.Kind.POOL,
            allowed_thing_types=["ASSET_THING"],
        )
        other.invites.add(group["lele"], group["lili"])
        drone = Thing.objects.create(
            code="DRN001", type=Thing.Type.ASSET_THING, owner=group["owner"], headline="Drone"
        )
        other.things.add(drone)
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            self._tell(group, group["lele"], thing=drone)

        assert group["lili"].email in {m.to[0] for m in mail.outbox}

    def test_the_next_day_they_are_sent_again(self, group, django_capture_on_commit_callbacks):
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)
        mail.outbox.clear()

        with time_machine.travel("2027-01-07 09:00:00+00:00", tick=False):
            with django_capture_on_commit_callbacks(execute=True):
                self._tell(group, group["lele"])

        assert group["lili"].email in {m.to[0] for m in mail.outbox}

    def test_the_cap_names_the_pool_in_the_log_and_nobody(
        self, group, django_capture_on_commit_callbacks, caplog
    ):
        self._spend(group, group["lele"], django_capture_on_commit_callbacks)

        with caplog.at_level("INFO", logger="core.services.booking_service"):
            with django_capture_on_commit_callbacks(execute=True):
                self._tell(group, group["lele"])

        (line,) = [r.getMessage() for r in caplog.records if "Pool" in r.getMessage()]
        assert "POOL01" in line
        for person in ("lele", "lili", "co", "owner"):
            assert group[person].email not in line and group[person].name not in line

    def test_with_rate_limits_off_there_is_no_cap(
        self, group, settings, django_capture_on_commit_callbacks
    ):
        settings.RATELIMIT_ENABLE = False
        mail.outbox.clear()

        self._spend(group, group["lele"], django_capture_on_commit_callbacks, times=12)

        assert len([m for m in mail.outbox if m.to == [group["lili"].email]]) == 12


class TestTheGroupsEmailsLeaveOffTheRequest:
    """One send per member, about a second each: a pool of some twenty-five people held
    the response past the router's 30 seconds with the booking already saved."""

    def test_in_production_the_response_does_not_wait_for_them(
        self, group, held_threads, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()
        others = {u.email for u in (group["owner"], group["co"], group["lili"])}

        with django_capture_on_commit_callbacks(execute=True):
            res = _book(group["lele"], group["van"])

        assert res.status_code == 201, res.data
        assert not others & {m.to[0] for m in mail.outbox}
        (thread,) = held_threads
        assert thread.daemon is True

        thread.target()

        assert others <= {m.to[0] for m in mail.outbox}

    def test_elsewhere_they_leave_at_once(self, group, django_capture_on_commit_callbacks):
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(group["lele"], group["van"])

        assert group["lili"].email in {m.to[0] for m in mail.outbox}


def test_the_thread_closes_its_database_connection_even_when_the_send_fails(held_threads):
    from core.services import email_service

    def broken():
        raise RuntimeError("SMTP down")

    email_service.send_in_background(broken)
    (thread,) = held_threads
    with pytest.raises(RuntimeError):
        thread.target()

    email_service.connection.close.assert_called_once_with()
