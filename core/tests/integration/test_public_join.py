"""Integration tests for login-to-act auto-join on PUBLIC collections (#5, phase 3).

A visitor who tries to act on a PUBLIC collection submits their email plus the
collection code to the join endpoint and is emailed a magic link; **pressing the
link** adds them to that collection's invitees (typing an
address is not proof it is yours, so nobody is joined on submit). The code only
joins PUBLIC, ACTIVE collections — never a PRIVATE one — and an unknown/non-public
code is silently ignored (same unified response, no enumeration oracle).
"""

import logging

import pytest
from django.core import mail
from django.core.cache import caches
from django.test import override_settings
from rest_framework.test import APIClient

from core.models import RSVP, Collection, Event, Thing, User

JOIN_URL = "/api/v1/auth/join/"


def press(rsvp):
    """Open the magic link — the click that joins."""
    return APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")


@pytest.fixture
def join_setup(db):
    owner = User.objects.create(code="JNOWN1", email="lala@your-domain.test", name="Owner")
    public = Collection.objects.create(
        code="JPUB01",
        owner=owner,
        headline="Open community",
        status="ACTIVE",
        visibility=Collection.Visibility.PUBLIC,
    )
    private = Collection.objects.create(
        code="JPRV01",
        owner=owner,
        headline="Closed group",
        status="ACTIVE",
        visibility=Collection.Visibility.PRIVATE,
    )
    inactive_public = Collection.objects.create(
        code="JINA01",
        owner=owner,
        headline="Archived",
        status="INACTIVE",
        visibility=Collection.Visibility.PUBLIC,
    )
    onboarding = Collection.objects.create(
        code="JONB01",
        owner=owner,
        headline="Demo",
        status="ACTIVE",
        is_onboarding=True,
    )
    return {
        "public": public,
        "private": private,
        "inactive_public": inactive_public,
        "onboarding": onboarding,
        "anon": APIClient(),
    }


@pytest.mark.django_db
class TestPublicAutoJoin:
    def test_public_code_creates_the_account_and_sends_the_link_but_joins_nobody(self, join_setup):
        """Typing an address is not proof it is yours: the membership waits."""
        mail.outbox.clear()
        resp = join_setup["anon"].post(
            JOIN_URL,
            {"email": "lele1@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        assert resp.status_code == 200
        user = User.objects.get(email="lele1@your-domain.test")
        # A magic-link RSVP was issued so the visitor can log in and then act…
        assert RSVP.objects.filter(user_code=user, action=RSVP.Action.MAGIC_LINK).exists()
        assert len(mail.outbox) == 1
        # …and the account belongs to no group at all, demonstration ones included.
        assert not join_setup["public"].invites.filter(code=user.code).exists()
        assert not join_setup["onboarding"].invites.filter(code=user.code).exists()
        assert not Event.objects.filter(
            kind=Event.Kind.MEMBER_JOINED, actor_code=user.code
        ).exists()

    def test_pressing_the_link_joins_the_collection(self, join_setup):
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lili7@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lili7@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)

        resp = press(rsvp)

        assert resp.status_code == 200
        assert resp.data["landing"] == "collection"
        assert resp.data["collection"] == "JPUB01"
        assert join_setup["public"].invites.filter(code=user.code).exists()

    def test_the_click_logs_the_join_with_its_source(self, join_setup):
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lele2@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lele2@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)

        press(rsvp)

        joined = Event.objects.get(kind=Event.Kind.MEMBER_JOINED, actor_code=user.code)
        assert joined.collection_code == "JPUB01"
        assert joined.source == Event.Source.PUBLIC

    def test_public_code_does_not_also_join_onboarding(self, join_setup):
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lele3@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lele3@your-domain.test")
        press(RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK))
        assert join_setup["public"].invites.filter(code=user.code).exists()
        assert not join_setup["onboarding"].invites.filter(code=user.code).exists()

    def test_the_collection_going_private_before_the_click_joins_nobody(self, join_setup):
        """A public door that closed between the send and the click stays closed.

        The link was asked for while the group was open; pressing it after the
        owner made it private must not walk a stranger into an invite-only group,
        and must not land them on a page that would answer 403.
        """
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lili@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lili@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)
        public = join_setup["public"]
        public.visibility = Collection.Visibility.PRIVATE
        public.save(update_fields=["visibility"])

        resp = press(rsvp)

        assert resp.status_code == 200
        assert not public.invites.filter(code=user.code).exists()
        assert not Event.objects.filter(
            kind=Event.Kind.MEMBER_JOINED, actor_code=user.code
        ).exists()
        # They are still signed in, and land by the general rule: Home.
        assert resp.data["landing"] == "home"
        assert "collection" not in resp.data
        assert "invited_collection" not in resp.data

    def test_the_collection_going_inactive_before_the_click_joins_nobody(self, join_setup):
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lolo@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lolo@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)
        public = join_setup["public"]
        public.status = "INACTIVE"
        public.save(update_fields=["status"])

        resp = press(rsvp)

        assert not public.invites.filter(code=user.code).exists()
        assert resp.data["landing"] == "home"

    def test_private_code_does_not_join(self, join_setup):
        """A PRIVATE collection's code buys nothing — not membership, not an account.

        The code of a private group circulates: it is in every URL its members
        ever paste. It must never be a way in, and since nothing is created
        without a valid target, it is not a way to mint an account either.
        """
        resp = join_setup["anon"].post(
            JOIN_URL,
            {"email": "lulu3@your-domain.test", "collection_code": "JPRV01"},
            format="json",
        )
        assert resp.status_code == 200
        assert not User.objects.filter(email="lulu3@your-domain.test").exists()
        assert not join_setup["private"].invites.filter(email="lulu3@your-domain.test").exists()

    def test_inactive_public_code_does_not_join(self, join_setup):
        resp = join_setup["anon"].post(
            JOIN_URL,
            {"email": "lulu4@your-domain.test", "collection_code": "JINA01"},
            format="json",
        )
        assert resp.status_code == 200
        assert not User.objects.filter(email="lulu4@your-domain.test").exists()
        assert (
            not join_setup["inactive_public"]
            .invites.filter(email="lulu4@your-domain.test")
            .exists()
        )

    def test_unknown_code_is_ignored(self, join_setup):
        """Answered exactly like a real one, and nothing happens behind it."""
        resp = join_setup["anon"].post(
            JOIN_URL,
            {"email": "lala12@your-domain.test", "collection_code": "NOPE00"},
            format="json",
        )
        assert resp.status_code == 200
        assert not User.objects.filter(email="lala12@your-domain.test").exists()

    def test_existing_user_can_join_via_public_code(self, join_setup):
        existing = User.objects.create(code="JEXST1", email="lele@your-domain.test", name="Member")
        resp = join_setup["anon"].post(
            JOIN_URL,
            {"email": "lele@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        assert resp.status_code == 200
        # Not yet: the owner of that mailbox has not pressed anything.
        assert not join_setup["public"].invites.filter(code=existing.code).exists()

        press(RSVP.objects.get(user_code=existing, action=RSVP.Action.MAGIC_LINK))

        assert join_setup["public"].invites.filter(code=existing.code).exists()

    def test_public_code_stamps_target_on_rsvp(self, join_setup):
        # The magic-link RSVP carries the collection as target_code so that, after
        # verifying, the visitor is redirected straight back to it (login-to-act).
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lulu@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lulu@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)
        assert rsvp.target_code == "JPUB01"

    def test_verify_public_join_returns_invited_collection(self, join_setup):
        # End-to-end #6: after joining via a public code, verifying the magic link
        # returns invited_collection so the SPA drops the visitor straight onto the
        # collection they came to act on — not the generic new-visitor landing.
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lala1@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email="lala1@your-domain.test")
        rsvp = RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)

        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert resp.status_code == 200
        assert resp.data["action"] == "MAGIC_LINK"
        assert resp.data["invited_collection"] == "JPUB01"
        assert resp.data["landing"] == "collection"
        assert resp.data["collection"] == "JPUB01"

    def test_a_targetless_join_with_no_group_lands_on_home(self, join_setup, user):
        """The landing a deployment with an open door gets: the general rule.

        Nothing in the standalone produces this RSVP any more — every join here
        carries a collection — so it is built directly rather than through the
        endpoint. It is kept, and kept tested, because a deployment that adds
        its own open door (`DEPLOYMENT_URLCONFS`) stamps exactly this shape, and
        `VerifyLinkView` is a shared file it must never have to edit. It used to
        be a "welcome" landing of that deployment's own; the visitor now goes
        where anyone else with the same groups would — here, with none, Home.
        """
        rsvp = RSVP.objects.create(
            user_code=user,
            user_email=user.email,
            action=RSVP.Action.MAGIC_LINK,
            origin=RSVP.Origin.POPIN,
        )

        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")

        assert resp.status_code == 200
        assert "invited_collection" not in resp.data
        assert resp.data["landing"] == "home"

    def test_public_code_magic_link_subject_names_collection(self, join_setup):
        # Joining a PUBLIC collection by code names it in the magic-link subject.
        mail.outbox.clear()
        join_setup["anon"].post(
            JOIN_URL,
            {"email": "lele4@your-domain.test", "collection_code": "JPUB01"},
            format="json",
        )
        assert "Open community" in mail.outbox[0].subject


@pytest.mark.django_db
class TestLoginToActReturnsToTheThing:
    """S13: a visitor who clicked "Reserve" on a thing lands back on *that thing*
    after the magic link, not the collection index — so the click they came to
    make is one tap away, not a hunt through the grid.

    The thing code rides in the join body, gets stashed on the magic-link RSVP's
    context, and is re-checked at verify time (it may have been hidden or moved
    out meanwhile). Anything that doesn't check out silently degrades to the
    collection landing — never an error, never a dead link.
    """

    def _thing_in_public(self, join_setup, status="ACTIVE"):
        thing = Thing.objects.create(
            code=f"THG{status[:3]}",
            owner=join_setup["public"].owner,
            type="GIFT_THING",
            headline="A lamp",
            status=status,
        )
        join_setup["public"].things.add(thing)
        return thing

    def _join(self, join_setup, email, **extra):
        join_setup["anon"].post(
            JOIN_URL, {"email": email, "collection_code": "JPUB01", **extra}, format="json"
        )
        user = User.objects.get(email=email)
        return RSVP.objects.get(user_code=user, action=RSVP.Action.MAGIC_LINK)

    def test_a_valid_thing_code_rides_through_to_the_landing(self, join_setup):
        thing = self._thing_in_public(join_setup)
        rsvp = self._join(join_setup, "lili1@your-domain.test", thing_code=thing.code)

        assert rsvp.context == {"join_source": "PUBLIC", "thing_code": thing.code}

        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert resp.data["landing"] == "collection"
        assert resp.data["collection"] == "JPUB01"
        assert resp.data["thing"] == thing.code

    def test_no_thing_code_lands_on_the_collection_as_before(self, join_setup):
        rsvp = self._join(join_setup, "lolo1@your-domain.test")
        assert rsvp.context == {"join_source": "PUBLIC"}
        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert "thing" not in resp.data

    def test_a_thing_from_another_collection_is_ignored(self, join_setup):
        other = Thing.objects.create(
            code="THGOTH", owner=join_setup["public"].owner, type="GIFT_THING", headline="Elsewhere"
        )
        # not added to JPUB01
        rsvp = self._join(join_setup, "lulu1@your-domain.test", thing_code=other.code)
        assert rsvp.context == {"join_source": "PUBLIC"}
        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert "thing" not in resp.data
        # ...and the join itself still worked.
        assert join_setup["public"].invites.filter(email="lulu1@your-domain.test").exists()

    def test_an_inactive_thing_is_ignored(self, join_setup):
        thing = self._thing_in_public(join_setup, status="INACTIVE")
        rsvp = self._join(join_setup, "lala2@your-domain.test", thing_code=thing.code)
        assert rsvp.context == {"join_source": "PUBLIC"}

    def test_an_unknown_thing_code_is_ignored(self, join_setup):
        rsvp = self._join(join_setup, "lala12@your-domain.test", thing_code="NOPE00")
        assert rsvp.context == {"join_source": "PUBLIC"}
        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert "thing" not in resp.data

    def test_a_thing_hidden_between_join_and_click_drops_to_the_collection(self, join_setup):
        thing = self._thing_in_public(join_setup)
        rsvp = self._join(join_setup, "lele5@your-domain.test", thing_code=thing.code)

        thing.status = "INACTIVE"
        thing.save(update_fields=["status"])

        resp = APIClient().get(f"/api/v1/auth/verify/{rsvp.token}/")
        assert resp.data["landing"] == "collection"
        assert resp.data["collection"] == "JPUB01"
        assert "thing" not in resp.data


@pytest.mark.django_db
class TestMemberJoinedIsLoggedOncePerJoin:
    """One person joining once must read as one join.

    The M2M add is idempotent and joining re-runs on every login-to-act visit, so
    logging MEMBER_JOINED unconditionally counted a returning member as a fresh
    join each time — inflating member-join counts and the guest→creator funnel in
    any funnel report, which reads one MEMBER_JOINED per person as the entry point.
    """

    EMAIL = "lili2@your-domain.test"

    def _pop_in(self, join_setup):
        """Type the address, then press the link that comes back — the join."""
        join_setup["anon"].post(
            JOIN_URL,
            {"email": self.EMAIL, "collection_code": "JPUB01"},
            format="json",
        )
        user = User.objects.get(email=self.EMAIL)
        return press(RSVP.objects.filter(user_code=user).latest("created"))

    def _joins(self, user, collection):
        return Event.objects.filter(
            kind=Event.Kind.MEMBER_JOINED,
            actor_code=user.code,
            collection_code=collection.code,
        ).count()

    def test_a_first_join_is_logged(self, join_setup):
        self._pop_in(join_setup)

        user = User.objects.get(email=self.EMAIL)
        assert self._joins(user, join_setup["public"]) == 1

    def test_re_entering_as_an_existing_member_logs_nothing_new(self, join_setup):
        # Three visits, one member: the login-to-act join fires on every attempt
        # to act on a public collection, not just the first.
        self._pop_in(join_setup)
        self._pop_in(join_setup)
        self._pop_in(join_setup)

        user = User.objects.get(email=self.EMAIL)
        assert self._joins(user, join_setup["public"]) == 1
        assert join_setup["public"].invites.filter(code=user.code).exists()

    def test_rejoining_after_leaving_is_a_real_join_and_logs_again(self, join_setup):
        self._pop_in(join_setup)
        user = User.objects.get(email=self.EMAIL)

        # Leaving takes the user out of invites, so coming back is a genuine join.
        join_setup["public"].invites.remove(user)
        self._pop_in(join_setup)

        assert self._joins(user, join_setup["public"]) == 2


@pytest.mark.django_db
class TestSignedInJoin:
    """`POST /collections/{code}/join/` — the same door, for a reader who
    already has an account.

    The login-to-act funnel converts an **anonymous** reader: they type an email
    and get a magic link. Someone already signed in fell straight through it —
    a magic link is no use to a live session — so the one reader with an account
    and the most intent had no way into a PUBLIC group at all. In COMMUNITY mode
    the page then offered them "Add thing", which the API refuses.
    """

    URL = "/api/v1/collections/{}/join/"

    def _join(self, client, collection):
        return client.post(self.URL.format(collection.code))

    def test_a_signed_in_visitor_can_join_a_public_collection(
        self, authenticated_client, user, join_setup
    ):
        public = join_setup["public"]

        res = self._join(authenticated_client, public)

        assert res.status_code == 200
        assert public.invites.filter(code=user.code).exists()
        # Same door as the anonymous one, so it is counted as the same door.
        joined = Event.objects.filter(
            kind=Event.Kind.MEMBER_JOINED, collection_code=public.code, actor_code=user.code
        )
        assert joined.count() == 1
        assert joined.first().source == Event.Source.PUBLIC

    def test_joining_twice_counts_one_person_once(self, authenticated_client, user, join_setup):
        """The funnel is idempotent by design — a double tap must not make one
        person look like two joins in the log any report reads."""
        public = join_setup["public"]

        assert self._join(authenticated_client, public).status_code == 200
        assert self._join(authenticated_client, public).status_code == 200

        assert (
            Event.objects.filter(
                kind=Event.Kind.MEMBER_JOINED, collection_code=public.code, actor_code=user.code
            ).count()
            == 1
        )

    def test_a_private_collection_does_not_confirm_it_exists(
        self, authenticated_client, user, join_setup
    ):
        """ "You may not join" would answer the question the 404 exists to
        refuse: whether that code names a real group."""
        private = join_setup["private"]

        res = self._join(authenticated_client, private)

        assert res.status_code == 404
        assert not private.invites.filter(code=user.code).exists()

    def test_a_member_of_a_private_collection_is_told_they_are_already_in(
        self, authenticated_client, user, join_setup
    ):
        """The other half of the invariant the view's 403 rests on.

        Together with the 404 above, this is what makes "not open to join"
        unreachable: `can_view` admits a non-owner to a PRIVATE collection only
        when they are invited, and an invited member is answered by the
        membership line before the public check is ever consulted. Neither test
        can enter that branch — these two are why, and they are what would go
        red if `can_view` were ever widened without revisiting it.
        """
        private = join_setup["private"]
        private.invites.add(user)

        res = self._join(authenticated_client, private)

        assert res.status_code == 200
        assert res.data == {"message": "You are a member of this collection"}

    def test_an_archived_collection_cannot_be_joined(self, authenticated_client, join_setup):
        res = self._join(authenticated_client, join_setup["inactive_public"])

        assert res.status_code == 404

    def test_the_owner_is_not_offered_a_way_into_their_own_collection(self, api_client, join_setup):
        owner = join_setup["public"].owner
        api_client.force_authenticate(user=owner)

        res = self._join(api_client, join_setup["public"])

        assert res.status_code == 400
        assert res.data["code"] == "already_owner"
        assert not join_setup["public"].invites.filter(code=owner.code).exists()
        assert not Event.objects.filter(
            kind=Event.Kind.MEMBER_JOINED, actor_code=owner.code
        ).exists()

    @pytest.mark.usefixtures("still_clock")
    @override_settings(
        RATELIMIT_ENABLE=True,
        CACHES={
            "default": {
                "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                "LOCATION": "signed-in-join-quota",
            }
        },
        COLLECTION_JOINS_PER_DAY=1,
    )
    def test_the_operators_daily_ceiling_applies_here_too(self, user, user2, join_setup):
        """A cap that only stopped strangers would be a cap anyone with an
        account could walk around — and an account costs one free mailbox.

        Two *different* people, each with their own client: the conftest's two
        authenticated fixtures share one `APIClient`, so the second
        `force_authenticate` would silently rebind the first.
        """
        caches["default"].clear()
        public = join_setup["public"]
        first, second = APIClient(), APIClient()
        first.force_authenticate(user=user)
        second.force_authenticate(user=user2)

        assert self._join(first, public).status_code == 200
        res = self._join(second, public)

        assert res.status_code == 429
        assert not public.invites.filter(code=user2.code).exists()

    @pytest.mark.usefixtures("still_clock")
    @override_settings(
        RATELIMIT_ENABLE=True,
        CACHES={
            "default": {
                "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                "LOCATION": "signed-in-join-quota",
            }
        },
        COLLECTION_JOINS_PER_DAY=1,
    )
    def test_a_full_day_still_lets_the_owner_and_a_member_in(self, user, user2, join_setup):
        """The daily ceiling stops whoever is not in yet, not someone already in: a
        member, or the owner, on a day the group has filled its quota gets the
        answer they always get, never "taken today's joins" about a group they
        belong to. One client per person: the conftest fixtures share one."""
        caches["default"].clear()
        public = join_setup["public"]
        member, stranger, founder = APIClient(), APIClient(), APIClient()
        member.force_authenticate(user=user)
        stranger.force_authenticate(user=user2)
        founder.force_authenticate(user=public.owner)

        # The one join the day allows, then proof that the day really is full.
        assert self._join(member, public).status_code == 200
        assert self._join(stranger, public).status_code == 429

        again = self._join(member, public)
        from_the_owner = self._join(founder, public)

        assert (again.status_code, again.data) == (
            200,
            {"message": "You are a member of this collection"},
        )
        assert (from_the_owner.status_code, from_the_owner.data) == (
            400,
            {"detail": "You already own this collection.", "code": "already_owner"},
        )
        assert (
            Event.objects.filter(
                kind=Event.Kind.MEMBER_JOINED, collection_code=public.code, actor_code=user.code
            ).count()
            == 1
        )
        assert not public.invites.filter(code=user2.code).exists()


def _records(security_log):
    """Only what the ``security`` logger wrote: caplog's handler also sits on the
    root, so a framework warning ("Too Many Requests") would otherwise count."""
    return [r for r in security_log.records if r.name == "security"]


@pytest.mark.django_db
class TestTheSecurityLogOfTheSignedInDoor:
    """``JoinView`` writes who joined what and who the daily ceiling turned away;
    the signed-in door has to leave the same trail."""

    QUOTA = {
        "RATELIMIT_ENABLE": True,
        "CACHES": {
            "default": {
                "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                "LOCATION": "public-join-security-log",
            }
        },
        "COLLECTION_JOINS_PER_DAY": 1,
    }

    @staticmethod
    def _join(client, collection):
        return client.post(f"/api/v1/collections/{collection.code}/join/")

    def test_a_join_names_the_user_the_collection_and_the_public_door(
        self, authenticated_client, user, join_setup, security_log
    ):
        public = join_setup["public"]
        security_log.set_level(logging.INFO, logger="security")

        self._join(authenticated_client, public)

        assert [r.levelname for r in _records(security_log)] == ["INFO"]
        line = _records(security_log)[0].getMessage()
        assert user.code in line
        assert public.code in line
        assert "via public" in line

    def test_joining_again_as_a_member_logs_nothing(
        self, authenticated_client, join_setup, security_log
    ):
        public = join_setup["public"]
        security_log.set_level(logging.INFO, logger="security")
        self._join(authenticated_client, public)
        assert len(_records(security_log)) == 1  # the join itself was logged
        security_log.clear()

        self._join(authenticated_client, public)

        assert _records(security_log) == []

    @pytest.mark.usefixtures("still_clock")
    @override_settings(**QUOTA)
    def test_a_refusal_for_the_daily_ceiling_is_a_warning_naming_the_collection(
        self, user, user2, join_setup, security_log
    ):
        caches["default"].clear()
        public = join_setup["public"]
        first, second = APIClient(), APIClient()
        first.force_authenticate(user=user)
        second.force_authenticate(user=user2)
        self._join(first, public)
        security_log.clear()

        assert self._join(second, public).status_code == 429

        assert [r.levelname for r in _records(security_log)] == ["WARNING"]
        line = _records(security_log)[0].getMessage()
        assert user2.code in line
        assert public.code in line
        assert "COLLECTION_JOINS_PER_DAY" in line
