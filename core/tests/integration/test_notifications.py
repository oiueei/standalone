"""
Integration tests for notification preferences and in-app inbox notifications.

Covers:
- _should_send helper: mandatory always on, activity/news respect user prefs,
  unknown email defaults to send.
- Representative Cat. 2 email (send_booking_decision_email) skips when notify_activity=False.
- Representative Cat. 3 email (send_digest_email) skips when notify_news=False.
- Cat. 1 email (send_magic_link_email) always sent regardless of prefs.
- PATCH /api/v1/users/{code}/ accepts notify_activity / notify_news.
- Token endpoint GET/PATCH round-trip; rejects invalid tokens.
- InAppNotification created for all user-action-triggered events.
"""

import datetime
from unittest.mock import patch

import pytest
from django.core import mail
from rest_framework import status
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import FAQ, RSVP, BookingPeriod, Collection, Thing, User
from core.models.notification import InAppNotification
from core.services.email_service import (
    CATEGORY_ACTIVITY,
    CATEGORY_MANDATORY,
    CATEGORY_NEWS,
    _should_send,
    make_digest_mute_token,
    make_notifications_token,
    send_booking_decision_email,
    send_digest_email,
    send_invite_rejected_email,
    send_magic_link_email,
)


@pytest.fixture
def noti_user(db):
    return User.objects.create(
        code="NOTI01", email="lala1@your-domain.test", name="Prefs User", notify_news=True
    )


def test_new_user_starts_subscribed_to_both_categories(db):
    """A new user receives both activity and news without opting in.

    News (Cat. 3 — the digest) used to default OFF, and
    the digest consequently reached almost nobody. Turning it on is only
    compatible with DESIGN §6 because of the per-collection mute below: the way
    out of one group's summaries no longer costs you the transactional email you
    need. If that mute is ever removed, this default has to go back to False.
    """
    fresh = User.objects.create(code="NEW01", email="lele@your-domain.test", name="Fresh")
    assert fresh.notify_news is True
    assert fresh.notify_activity is True


def test_new_collection_sends_a_monthly_digest_by_default(db):
    """A new collection is born sending a monthly summary.

    The other half of the same 2026-08 change: `notify_news` defaulting on is
    worth nothing while every collection defaults to `NONE`, which is the state
    that made the digest unreachable. Both ends had to move, and the Create form
    has to show the field (it didn't) so an owner isn't mailing their members
    without knowing.
    """
    owner = User.objects.create(code="DGDEF1", email="lele1@your-domain.test", name="Owner")
    collection = Collection.objects.create(code="DGDEF2", owner=owner, headline="Fresh")
    assert collection.digest_frequency == Collection.DigestFrequency.MONTHLY


def test_muting_one_collection_stops_only_that_digest(db, noti_user):
    """A member who silences a group stops that group's digest and no other.

    This is the guarantee that makes notify_news default True defensible, so it
    is asserted on both sides: the muted collection sends nothing, an unmuted
    one still lands in the same person's inbox.
    """
    owner = User.objects.create(code="DGOWN1", email="lili@your-domain.test", name="Owner")
    noisy = Collection.objects.create(code="DGNOI1", owner=owner, headline="Noisy")
    quiet = Collection.objects.create(code="DGQUI1", owner=owner, headline="Quiet")
    for col in (noisy, quiet):
        col.invites.add(noti_user)
    noisy.digest_muted.add(noti_user)

    mail.outbox.clear()
    send_digest_email("Noisy", noisy.code, ["A thing"], [noti_user.email], collection=noisy)
    assert mail.outbox == [], "the muted collection must not reach this member"

    send_digest_email("Quiet", quiet.code, ["A thing"], [noti_user.email], collection=quiet)
    assert len(mail.outbox) == 1, "muting one group must not silence the others"


def test_muting_a_collection_leaves_its_activity_email_alone(db, noti_user):
    """The mute is about a group's news, not about the group.

    A member who silences the weekly summary still has to hear that their own
    hold was decided — the whole point of keeping the two categories apart.
    """
    owner = User.objects.create(code="DGOWN2", email="lolo@your-domain.test", name="Owner")
    collection = Collection.objects.create(code="DGCOL2", owner=owner, headline="Group")
    collection.invites.add(noti_user)
    collection.digest_muted.add(noti_user)

    mail.outbox.clear()
    assert _should_send(noti_user.email, CATEGORY_ACTIVITY, collection=collection) is True
    assert _should_send(noti_user.email, CATEGORY_NEWS, collection=collection) is False


def test_should_send_mandatory_always_true(db, noti_user):
    noti_user.notify_activity = False
    noti_user.notify_news = False
    noti_user.save()
    assert _should_send(noti_user.email, CATEGORY_MANDATORY) is True


def test_should_send_respects_activity_and_news(db, noti_user):
    noti_user.notify_activity = False
    noti_user.notify_news = True
    noti_user.save()
    assert _should_send(noti_user.email, CATEGORY_ACTIVITY) is False
    assert _should_send(noti_user.email, CATEGORY_NEWS) is True


def test_should_send_unknown_email_defaults_to_true(db):
    assert _should_send("lolo1@your-domain.test", CATEGORY_ACTIVITY) is True
    assert _should_send("lolo1@your-domain.test", CATEGORY_NEWS) is True


def test_magic_link_always_sent_even_when_opted_out(db, noti_user):
    noti_user.notify_activity = False
    noti_user.notify_news = False
    noti_user.save()
    mail.outbox.clear()
    send_magic_link_email(noti_user.email, "http://your-domain.test/magic/ABC123")
    assert len(mail.outbox) == 1


def test_activity_email_skipped_when_opted_out(db, noti_user):
    owner = User.objects.create(code="OWN001", email="lala@your-domain.test", name="Owner")
    collection = Collection.objects.create(code="COL001", owner=owner, headline="Club")
    thing = Thing.objects.create(code="THG001", owner=owner, headline="Item")
    collection.things.add(thing)
    booking = BookingPeriod.objects.create(
        code="BKG001",
        thing_code=thing,
        requester_code=noti_user,
        requester_email=noti_user.email,
        owner_code=owner,
        status="ACCEPTED",
    )

    noti_user.notify_activity = False
    noti_user.save()
    mail.outbox.clear()
    send_booking_decision_email(booking, thing, accepted=True)
    assert len(mail.outbox) == 0

    noti_user.notify_activity = True
    noti_user.save()
    send_booking_decision_email(booking, thing, accepted=True)
    assert len(mail.outbox) == 1


def test_invite_rejected_email_content(db):
    """Previously only asserted through mocks in test_views.py/test_notifications.py
    — never verified a real message reached mail.outbox with the right content."""
    mail.outbox.clear()
    send_invite_rejected_email("Jamie", "Book Club", "lala2@your-domain.test")
    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == ["lala2@your-domain.test"]
    assert "Jamie" in mail.outbox[0].body
    assert "Book Club" in mail.outbox[0].body


def test_news_email_skipped_when_opted_out(db, noti_user):
    second = User.objects.create(
        code="NOTI02", email="lulu@your-domain.test", name="Second", notify_news=True
    )
    noti_user.notify_news = False
    noti_user.save()
    mail.outbox.clear()

    send_digest_email("Club", "COLL01", ["Thing A"], [noti_user.email, second.email])
    assert len(mail.outbox) == 1
    assert mail.outbox[0].to == [second.email]


def test_member_can_mute_and_unmute_a_collection_digest(db, noti_user):
    """The member-facing switch round-trips, and the serializer reports it back.

    `is_digest_muted` is what renders the toggle in its correct position, so a
    mute the API accepted but the read endpoint denied would leave the member
    clicking a control that springs back on every reload.
    """
    owner = User.objects.create(code="DGOWN3", email="lala3@your-domain.test", name="Owner")
    collection = Collection.objects.create(
        code="DGCOL3", owner=owner, headline="Group", visibility=Collection.Visibility.PUBLIC
    )
    collection.invites.add(noti_user)
    client = APIClient()
    token = RefreshToken.for_user(noti_user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")

    resp = client.post(
        f"/api/v1/collections/{collection.code}/digest/", {"muted": True}, format="json"
    )
    assert resp.status_code == 200
    assert collection.digest_muted.filter(code=noti_user.code).exists()
    assert client.get(f"/api/v1/collections/{collection.code}/").data["is_digest_muted"] is True

    resp = client.post(
        f"/api/v1/collections/{collection.code}/digest/", {"muted": False}, format="json"
    )
    assert resp.status_code == 200
    assert not collection.digest_muted.filter(code=noti_user.code).exists()
    assert client.get(f"/api/v1/collections/{collection.code}/").data["is_digest_muted"] is False


def test_the_founder_can_mute_and_unmute_the_digest_they_now_receive(db):
    """The summary goes to the whole team, the founder included, so the founder has
    the same switch: accepted, and read back as `is_digest_muted`."""
    owner = User.objects.create(code="DGOWN7", email="lala7@your-domain.test", name="Founder")
    collection = Collection.objects.create(code="DGCOL7", owner=owner, headline="Group")
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(owner).access_token}")
    url = f"/api/v1/collections/{collection.code}/digest/"
    assert client.get(f"/api/v1/collections/{collection.code}/").data["is_digest_muted"] is False

    assert client.post(url, {"muted": True}, format="json").status_code == 200
    assert collection.digest_muted.filter(code=owner.code).exists()
    assert client.get(f"/api/v1/collections/{collection.code}/").data["is_digest_muted"] is True

    assert client.post(url, {"muted": False}, format="json").status_code == 200
    assert not collection.digest_muted.filter(code=owner.code).exists()
    assert client.get(f"/api/v1/collections/{collection.code}/").data["is_digest_muted"] is False


def test_digest_pref_rejects_a_body_without_a_boolean(db, noti_user):
    """A missing or non-boolean `muted` is a 400, not a silent un-mute.

    The view reads the flag straight from the body, so a typo'd or absent field
    falling through to `else: remove()` would quietly re-subscribe someone who
    asked to be left alone.
    """
    owner = User.objects.create(code="DGOWN6", email="lele2@your-domain.test", name="Owner")
    collection = Collection.objects.create(code="DGCOL6", owner=owner, headline="Group")
    collection.invites.add(noti_user)
    collection.digest_muted.add(noti_user)
    client = APIClient()
    token = RefreshToken.for_user(noti_user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")

    for body in ({}, {"muted": "false"}, {"muted": None}):
        resp = client.post(f"/api/v1/collections/{collection.code}/digest/", body, format="json")
        assert resp.status_code == 400, f"{body} should not be accepted"
    assert collection.digest_muted.filter(code=noti_user.code).exists(), (
        "a rejected request must leave the existing preference untouched"
    )


def test_non_member_cannot_mute_a_collection_digest(db, noti_user):
    """A stranger's POST must not write a row against someone else's group.

    The endpoint is unguarded by any object permission class, so membership is
    the only thing standing between an arbitrary code and a write.
    """
    owner = User.objects.create(code="DGOWN4", email="lili1@your-domain.test", name="Owner")
    collection = Collection.objects.create(
        code="DGCOL4", owner=owner, headline="Not yours", visibility=Collection.Visibility.PUBLIC
    )
    client = APIClient()
    token = RefreshToken.for_user(noti_user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")

    resp = client.post(
        f"/api/v1/collections/{collection.code}/digest/", {"muted": True}, format="json"
    )
    assert resp.status_code == 400
    assert collection.digest_muted.count() == 0, "the denied request must not have written"


def test_digest_footer_link_mutes_that_collection_without_a_login(db, noti_user):
    """The unsubscribe in the digest footer works for someone with no session.

    This is the whole justification for notify_news defaulting to True: if the
    one-click exit needed a login it would be harder to leave than to be
    enrolled, which is the DESIGN §6 line.
    """
    owner = User.objects.create(code="DGOWN5", email="lolo2@your-domain.test", name="Owner")
    collection = Collection.objects.create(code="DGCOL5", owner=owner, headline="Group")
    collection.invites.add(noti_user)

    mail.outbox.clear()
    send_digest_email(
        "Group", collection.code, ["A thing"], [noti_user.email], collection=collection
    )
    assert len(mail.outbox) == 1
    token = make_digest_mute_token(noti_user, collection)
    assert f"/digest/mute/{token}" in mail.outbox[0].body, "the footer must carry the link"

    # No credentials — an unauthenticated client, as from a mail app.
    resp = APIClient().post(f"/api/v1/digest/mute/{token}/")
    assert resp.status_code == 200
    assert collection.digest_muted.filter(code=noti_user.code).exists()

    mail.outbox.clear()
    send_digest_email(
        "Group", collection.code, ["A thing"], [noti_user.email], collection=collection
    )
    assert mail.outbox == [], "the next digest must not be sent after unsubscribing"


def test_the_mute_answer_names_the_kind_so_a_pool_can_say_which_emails_stopped(
    db, noti_user, collection
):
    """A pool's link silences its emails about the shared things, not only a summary:
    the page says so, and it learns the collection's kind from the answer."""
    collection.kind = "POOL"
    collection.save(update_fields=["kind"])

    resp = APIClient().post(f"/api/v1/digest/mute/{make_digest_mute_token(noti_user, collection)}/")

    assert resp.status_code == 200
    assert resp.data["collection_kind"] == "POOL"


def test_digest_mute_token_rejects_a_tampered_signature(db):
    """An unsigned or edited token must not write anything.

    The token names both the user and the collection, so a forgeable one would
    let anybody unsubscribe anybody from any group.
    """
    resp = APIClient().post("/api/v1/digest/mute/NOTI01:DGCOL5/")
    assert resp.status_code == 401


def test_patch_me_updates_prefs(db, noti_user):
    client = APIClient()
    token = RefreshToken.for_user(noti_user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")

    resp = client.put(
        f"/api/v1/users/{noti_user.code}/",
        {"notify_activity": False, "notify_news": False},
        format="json",
    )
    assert resp.status_code == 200
    noti_user.refresh_from_db()
    assert noti_user.notify_activity is False
    assert noti_user.notify_news is False


def test_notifications_token_endpoint_round_trip(db, noti_user):
    client = APIClient()
    token = make_notifications_token(noti_user)

    resp = client.get(f"/api/v1/notifications/token/{token}/")
    assert resp.status_code == 200
    assert resp.json() == {"notify_activity": True, "notify_news": True}

    resp = client.patch(
        f"/api/v1/notifications/token/{token}/",
        {"notify_news": False},
        format="json",
    )
    assert resp.status_code == 200
    noti_user.refresh_from_db()
    assert noti_user.notify_news is False
    assert noti_user.notify_activity is True


def test_notifications_token_rejects_invalid(db):
    client = APIClient()
    resp = client.get("/api/v1/notifications/token/not-a-real-token/")
    assert resp.status_code == 401


def test_notifications_token_is_salt_scoped(db, noti_user):
    """L3: the prefs token is a TimestampSigner signature scoped to the
    'notifications-prefs' salt — a valid one resolves to the user, but a
    signature minted with another salt (or garbage) is rejected."""
    from django.core.signing import TimestampSigner

    from core.services.email_service import verify_notifications_token

    assert verify_notifications_token(make_notifications_token(noti_user)) == noti_user.code
    # Same payload, different salt → not a valid prefs token here.
    other = TimestampSigner(salt="something-else").sign(noti_user.code)
    assert verify_notifications_token(other) is None
    assert verify_notifications_token("garbage") is None


# ---------------------------------------------------------------------------
# InAppNotification creation tests
# ---------------------------------------------------------------------------


def _make_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")
    return client


def _make_booking(owner, requester, thing, thing_type="GIFT_THING", start_date=None, end_date=None):
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type=thing_type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=owner,
        start_date=start_date,
        end_date=end_date,
        status="PENDING",
    )


@pytest.fixture
def two_users(db):
    owner = User.objects.create(code="OWN001", email="lala@your-domain.test", name="Owner")
    requester = User.objects.create(code="REQ001", email="lili2@your-domain.test", name="Requester")
    return owner, requester


@pytest.fixture
def thing_with_collection(db, two_users):
    owner, requester = two_users
    thing = Thing.objects.create(code="THG001", owner=owner, headline="My Thing", type="GIFT_THING")
    collection = Collection.objects.create(code="COL001", owner=owner, headline="My Collection")
    collection.things.add(thing)
    collection.invites.add(requester)
    return thing, collection


@pytest.mark.django_db
def test_booking_accept_via_api_creates_in_app_notification(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    booking = _make_booking(owner, requester, thing)
    client = _make_client(owner)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = client.post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    )
    assert notif.payload["thing_headline"] == thing.headline
    assert notif.payload["owner_name"] == owner.name
    # A gift asks for no dates, so the decision notice carries none to show —
    # but it does carry the booking's code, like the request-side notice.
    assert notif.payload["booking_code"] == booking.code
    assert "start_date" not in notif.payload
    assert "end_date" not in notif.payload


@pytest.mark.django_db
def test_the_team_sees_a_co_curators_decision(two_users, thing_with_collection):
    """A hold request is a question put to whoever runs the thing, so its answer
    reaches the rest of them: the founder hears a co-curator's accept, the
    co-curator who pressed it gets no card about their own call ("You confirmed…"
    was the reader being told what they had just done), and the
    requester gets their own BOOKING_ACCEPTED — not a "somebody decided" line about
    their own request."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    co_curator = User.objects.create(
        code="COC002", email="lala11@your-domain.test", name="Co-Curator"
    )
    collection.invites.add(co_curator)
    collection.co_owners.add(co_curator)
    start = datetime.date.today() + datetime.timedelta(days=2)
    end = start + datetime.timedelta(days=3)
    booking = _make_booking(
        owner, requester, thing, thing_type="LEND_THING", start_date=start, end_date=end
    )

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = _make_client(co_curator).post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    to_owner = InAppNotification.objects.get(
        user=owner, type=InAppNotification.Type.BOOKING_DECIDED
    )
    assert "by_you" not in to_owner.payload
    assert to_owner.payload["decider_name"] == co_curator.name
    assert to_owner.payload["requester_name"] == requester.name
    assert to_owner.payload["accepted"] is True
    assert to_owner.payload["booking_code"] == booking.code
    assert (to_owner.payload["start_date"], to_owner.payload["end_date"]) == (
        str(start),
        str(end),
    )

    # Whoever decided is not told about it: they did it a moment ago.
    assert not InAppNotification.objects.filter(
        user=co_curator, type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()

    # The requester's copy is their BOOKING_ACCEPTED — no decided-trail on top.
    assert not InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()
    assert InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    ).exists()


@pytest.mark.django_db
@pytest.mark.parametrize("who", ["named", "unnamed"])
def test_the_request_and_its_decision_call_the_requester_the_same_thing(
    two_users, thing_with_collection, who
):
    """The inbox was inconsistent: "New request" showed the requester's email and "Request
    confirmed" called the same person "a member" — the request used their display
    name (name, else email) and the decision the bare name. Both readers manage the
    thing and the request already showed them the address, so the decision names
    them the way the request did."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    if who == "unnamed":
        requester.name = ""
        requester.save(update_fields=["name"])
    co_curator = User.objects.create(
        code="COC004", email="lulu1@your-domain.test", name="Co-Curator"
    )
    collection.invites.add(co_curator)
    collection.co_owners.add(co_curator)

    with (
        patch("core.services.email_service.send_booking_request_email"),
        patch("core.services.email_service.send_booking_confirmation_email"),
    ):
        resp = _make_client(requester).post(
            f"/api/v1/things/{thing.code}/request/", {}, format="json"
        )
    assert resp.status_code == status.HTTP_201_CREATED
    asked = InAppNotification.objects.get(
        user=owner, type=InAppNotification.Type.BOOKING_REQUESTED
    ).payload["requester_name"]
    booking = BookingPeriod.objects.get(thing_code=thing, requester_code=requester)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = _make_client(co_curator).post(f"/api/v1/bookings/{booking.code}/accept/")
    assert resp.status_code == status.HTTP_200_OK
    decided = InAppNotification.objects.get(
        user=owner, type=InAppNotification.Type.BOOKING_DECIDED
    ).payload["requester_name"]

    assert decided == asked
    assert decided == (requester.email if who == "unnamed" else requester.name)


@pytest.mark.django_db
def test_a_manager_who_asked_gets_no_team_trail_about_their_own_request(
    two_users, thing_with_collection
):
    """A co-curator can request a teammate's thing in the same collection — and
    is then both the requester and one of the thing's managers. Their copy of
    the decision is the requester's own BOOKING_ACCEPTED; a team trail about
    their own request on top would be noise in their inbox. And the founder, who
    decided, gets none either: the team's record is for the others, so with
    only these two managers nobody is left to tell."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    collection.co_owners.add(requester)
    booking = _make_booking(owner, requester, thing)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = _make_client(owner).post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    assert not InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()
    assert InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    ).exists()
    assert not InAppNotification.objects.filter(
        type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()


@pytest.mark.django_db
def test_the_owner_who_rejects_by_email_link_gets_no_record_of_their_own_call(
    two_users, thing_with_collection
):
    owner, requester = two_users
    thing, _ = thing_with_collection
    booking = _make_booking(owner, requester, thing)
    rsvp = RSVP.objects.create(
        user_code=owner,
        user_email=owner.email,
        action="BOOKING_REJECT",
        target_code=booking.code,
    )

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = APIClient().post(f"/api/v1/auth/verify/{rsvp.token}/")

    assert resp.status_code == status.HTTP_200_OK
    # The requester hears the "no"; the owner, who pressed the link, is not told
    # what they just did.
    assert InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_REJECTED
    ).exists()
    assert not InAppNotification.objects.filter(
        user=owner, type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()


@pytest.mark.django_db
def test_a_community_thing_decided_by_its_one_manager_leaves_no_team_record(
    two_users, thing_with_collection
):
    """COMMUNITY contributes, it doesn't co-manage: a thing's managers there are
    just its owner, who is also the one deciding — nobody else to tell, so no team
    record at all. The requester still hears their own answer."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    collection.mode = Collection.Mode.COMMUNITY
    collection.save()
    booking = _make_booking(owner, requester, thing)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = _make_client(owner).post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    assert not InAppNotification.objects.filter(
        type=InAppNotification.Type.BOOKING_DECIDED
    ).exists()
    assert InAppNotification.objects.filter(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    ).exists()


@pytest.mark.django_db
def test_the_decision_record_outlives_the_cleared_request(two_users, thing_with_collection):
    """`_clear_request_notifications` matches by payload__booking_code but is
    type-scoped to BOOKING_REQUESTED; the decision record carries the same code
    under another type and must survive it. Without the type in that filter, the
    co-curator's record of the owner's decision would vanish with the question."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    co_curator = User.objects.create(
        code="COC003", email="lala4@your-domain.test", name="Co-Curator"
    )
    collection.invites.add(co_curator)
    collection.co_owners.add(co_curator)

    with (
        patch("core.services.email_service.send_booking_request_email"),
        patch("core.services.email_service.send_booking_confirmation_email"),
    ):
        resp = _make_client(requester).post(
            f"/api/v1/things/{thing.code}/request/", {}, format="json"
        )
    assert resp.status_code == status.HTTP_201_CREATED
    booking = BookingPeriod.objects.get(thing_code=thing, requester_code=requester)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = _make_client(owner).post(f"/api/v1/bookings/{booking.code}/accept/")
    assert resp.status_code == status.HTTP_200_OK

    assert not InAppNotification.objects.filter(
        user=co_curator, type=InAppNotification.Type.BOOKING_REQUESTED
    ).exists()
    decided = InAppNotification.objects.filter(
        user=co_curator, type=InAppNotification.Type.BOOKING_DECIDED
    )
    assert [n.payload["booking_code"] for n in decided] == [booking.code]


@pytest.mark.django_db
def test_an_accepted_loan_decision_notice_carries_the_dates(two_users, thing_with_collection):
    """The requester asked for dates; the answer has to say which ones were
    agreed to, the same way their request told the owner (2026-09-29)."""
    owner, requester = two_users
    thing, _ = thing_with_collection
    start = datetime.date.today() + datetime.timedelta(days=2)
    end = start + datetime.timedelta(days=3)
    booking = _make_booking(
        owner, requester, thing, thing_type="LEND_THING", start_date=start, end_date=end
    )
    client = _make_client(owner)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = client.post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    )
    assert (notif.payload["start_date"], notif.payload["end_date"]) == (str(start), str(end))
    assert notif.payload["booking_code"] == booking.code


@pytest.mark.django_db
def test_a_co_curators_decision_is_signed_by_the_co_curator(two_users, thing_with_collection):
    """Since 2026-09 a PROPRIETARY collection's co-curator may decide its holds.
    The requester's notice must name whoever actually decided: signed by the
    thing's owner, a co-curator's accept would read as the founder confirming
    a request she never saw."""
    owner, requester = two_users
    thing, collection = thing_with_collection
    co_curator = User.objects.create(
        code="COC001", email="lala11@your-domain.test", name="Co-Curator"
    )
    collection.invites.add(co_curator)
    collection.co_owners.add(co_curator)
    booking = _make_booking(owner, requester, thing)
    client = _make_client(co_curator)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = client.post(f"/api/v1/bookings/{booking.code}/accept/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    )
    assert notif.payload["owner_name"] == co_curator.name


@pytest.mark.django_db
def test_booking_reject_via_api_creates_in_app_notification(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    booking = _make_booking(owner, requester, thing)
    client = _make_client(owner)

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = client.post(f"/api/v1/bookings/{booking.code}/reject/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=requester, type=InAppNotification.Type.BOOKING_REJECTED
    )
    assert notif.payload["thing_headline"] == thing.headline


@pytest.mark.django_db
def test_booking_accept_via_rsvp_creates_in_app_notification(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    booking = _make_booking(owner, requester, thing)
    rsvp = RSVP.objects.create(
        user_code=owner,
        user_email=owner.email,
        action="BOOKING_ACCEPT",
        target_code=booking.code,
    )
    client = APIClient()

    with patch("core.services.email_service.send_booking_decision_email"):
        resp = client.post(f"/api/v1/auth/verify/{rsvp.token}/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=requester, type=InAppNotification.Type.BOOKING_ACCEPTED
    )
    # The emailed link was minted to the owner's address alone, so the decision
    # is signed by the owner, not by whoever the fallback would pick.
    assert notif.payload["owner_name"] == owner.name


@pytest.mark.django_db
def test_booking_request_creates_in_app_notification_for_owner(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    client = _make_client(requester)

    with (
        patch("core.services.email_service.send_booking_request_email"),
        patch("core.services.email_service.send_booking_confirmation_email"),
    ):
        resp = client.post(f"/api/v1/things/{thing.code}/request/", {}, format="json")

    assert resp.status_code == status.HTTP_201_CREATED
    notif = InAppNotification.objects.get(user=owner, type=InAppNotification.Type.BOOKING_REQUESTED)
    assert notif.payload["thing_headline"] == thing.headline
    assert notif.payload["requester_name"] == requester.name
    # A gift asks for no dates, so the notice carries none to show.
    assert "start_date" not in notif.payload
    assert "end_date" not in notif.payload


@pytest.mark.django_db
@pytest.mark.parametrize("thing_type", ["LEND_THING", "RENT_THING"])
def test_a_loan_or_rental_request_notice_carries_the_dates_asked_for(
    two_users, thing_with_collection, thing_type
):
    owner, requester = two_users
    thing, _ = thing_with_collection
    thing.type = thing_type
    thing.save()
    start = datetime.date.today() + datetime.timedelta(days=2)
    end = start + datetime.timedelta(days=3)

    with (
        patch("core.services.email_service.send_booking_request_email"),
        patch("core.services.email_service.send_booking_confirmation_email"),
    ):
        resp = _make_client(requester).post(
            f"/api/v1/things/{thing.code}/request/",
            {"start_date": str(start), "end_date": str(end)},
            format="json",
        )

    assert resp.status_code == status.HTTP_201_CREATED, resp.content
    notif = InAppNotification.objects.get(user=owner, type=InAppNotification.Type.BOOKING_REQUESTED)
    assert (notif.payload["start_date"], notif.payload["end_date"]) == (str(start), str(end))


@pytest.mark.django_db
def test_faq_question_creates_in_app_notification_for_owner(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    client = _make_client(requester)

    with patch("core.views.faq.send_faq_question_email"):
        resp = client.post(
            f"/api/v1/things/{thing.code}/faq/", {"question": "Is this available?"}, format="json"
        )

    assert resp.status_code == status.HTTP_201_CREATED
    notif = InAppNotification.objects.get(user=owner, type=InAppNotification.Type.FAQ_QUESTION)
    assert notif.payload["thing_headline"] == thing.headline
    assert notif.payload["questioner_name"] == requester.name


@pytest.mark.django_db
def test_faq_answer_creates_in_app_notification_for_questioner(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    faq = FAQ.objects.create(
        code="FAQ001",
        thing=thing,
        questioner=requester,
        question="Is this available?",
    )
    client = _make_client(owner)

    with patch("core.views.faq.send_faq_answer_email"):
        resp = client.post(f"/api/v1/faq/{faq.code}/answer/", {"answer": "Yes!"}, format="json")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(user=requester, type=InAppNotification.Type.FAQ_ANSWERED)
    assert notif.payload["thing_headline"] == thing.headline


@pytest.mark.django_db
def test_faq_hide_creates_in_app_notification_for_questioner(two_users, thing_with_collection):
    owner, requester = two_users
    thing, _ = thing_with_collection
    faq = FAQ.objects.create(
        code="FAQ002",
        thing=thing,
        questioner=requester,
        question="Is this available?",
    )
    client = _make_client(owner)

    with patch("core.views.faq.send_faq_hide_email"):
        resp = client.post(f"/api/v1/faq/{faq.code}/hide/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(user=requester, type=InAppNotification.Type.FAQ_HIDDEN)
    assert notif.payload["thing_headline"] == thing.headline


@pytest.mark.django_db
def test_invite_rejected_creates_in_app_notification_for_owner(two_users):
    owner, invitee = two_users
    collection = Collection.objects.create(code="COL003", owner=owner, headline="My Collection")
    rsvp = RSVP.objects.create(
        user_code=invitee,
        user_email=invitee.email,
        action="COLLECTION_REJECT",
        target_code=collection.code,
    )
    client = APIClient()

    with patch("core.views.auth.send_invite_rejected_email"):
        resp = client.get(f"/api/v1/auth/verify/{rsvp.token}/")

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(user=owner, type=InAppNotification.Type.INVITE_REJECTED)
    assert notif.payload["collection_headline"] == collection.headline
    assert notif.payload["invitee_name"] == invitee.name


@pytest.mark.django_db
def test_collection_revoke_creates_in_app_notification_for_removed_user(two_users):
    owner, invitee = two_users
    collection = Collection.objects.create(code="COL004", owner=owner, headline="My Collection")
    collection.invites.add(invitee)
    client = _make_client(owner)

    with patch("core.views.collections.send_collection_revoke_email"):
        resp = client.delete(
            f"/api/v1/collections/{collection.code}/invite/",
            {"user_code": invitee.code},
            format="json",
        )

    assert resp.status_code == status.HTTP_200_OK
    notif = InAppNotification.objects.get(
        user=invitee, type=InAppNotification.Type.COLLECTION_REVOKED
    )
    assert notif.payload["collection_headline"] == collection.headline


# ---------------------------------------------------------------------------
# Inbox endpoint tests
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_inbox_get_returns_notifications_for_authenticated_user(two_users):
    owner, requester = two_users
    InAppNotification.objects.create(
        code="NTF001",
        user=owner,
        type=InAppNotification.Type.BOOKING_ACCEPTED,
        payload={"thing_headline": "Widget"},
    )
    InAppNotification.objects.create(
        code="NTF002",
        user=requester,
        type=InAppNotification.Type.BOOKING_REJECTED,
        payload={"thing_headline": "Gadget"},
    )
    client = _make_client(owner)

    resp = client.get("/api/v1/inbox/")

    assert resp.status_code == status.HTTP_200_OK
    assert len(resp.data) == 1
    assert resp.data[0]["code"] == "NTF001"
    assert resp.data[0]["type"] == InAppNotification.Type.BOOKING_ACCEPTED
    assert resp.data[0]["payload"]["thing_headline"] == "Widget"


@pytest.mark.django_db
def test_inbox_get_returns_empty_list_when_no_notifications(two_users):
    owner, _ = two_users
    client = _make_client(owner)

    resp = client.get("/api/v1/inbox/")

    assert resp.status_code == status.HTTP_200_OK
    assert resp.data == []


@pytest.mark.django_db
def test_inbox_get_requires_authentication():
    client = APIClient()
    resp = client.get("/api/v1/inbox/")
    assert resp.status_code == status.HTTP_401_UNAUTHORIZED


@pytest.mark.django_db
def test_inbox_delete_removes_notification(two_users):
    owner, _ = two_users
    notif = InAppNotification.objects.create(
        code="NTF003",
        user=owner,
        type=InAppNotification.Type.BOOKING_ACCEPTED,
        payload={},
    )
    client = _make_client(owner)

    resp = client.delete(f"/api/v1/inbox/{notif.code}/")

    assert resp.status_code == 204
    assert not InAppNotification.objects.filter(code="NTF003").exists()


@pytest.mark.django_db
def test_inbox_delete_cannot_remove_other_users_notification(two_users):
    owner, requester = two_users
    notif = InAppNotification.objects.create(
        code="NTF004",
        user=owner,
        type=InAppNotification.Type.BOOKING_ACCEPTED,
        payload={},
    )
    client = _make_client(requester)

    resp = client.delete(f"/api/v1/inbox/{notif.code}/")

    assert resp.status_code == 404
    assert InAppNotification.objects.filter(code="NTF004").exists()


@pytest.mark.django_db
def test_inbox_delete_nonexistent_notification_returns_404(two_users):
    owner, _ = two_users
    client = _make_client(owner)

    resp = client.delete("/api/v1/inbox/ZZZZZZ/")

    assert resp.status_code == 404


@pytest.mark.django_db
def test_inbox_get_on_item_route_returns_405_not_500(two_users):
    # GET /inbox/{code}/ is not a feature (only the collection is listable). The
    # crossed route must return a clean 405, not a TypeError-driven 500.
    owner, _ = two_users
    client = _make_client(owner)

    resp = client.get("/api/v1/inbox/ANYCOD/")

    assert resp.status_code == 405


@pytest.mark.django_db
def test_inbox_delete_on_collection_route_returns_405_not_500(two_users):
    # DELETE /inbox/ has no target notification — a clean 405, not a 500.
    owner, _ = two_users
    client = _make_client(owner)

    resp = client.delete("/api/v1/inbox/")

    assert resp.status_code == 405
