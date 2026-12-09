from django.db import models
from django.db.models import Q
from django.utils import timezone

from core.utils import generate_id

from .user import User


class InAppNotification(models.Model):
    class Type(models.TextChoices):
        BROADCAST = "BROADCAST"
        COLLECTION_DELETED = "COLLECTION_DELETED"
        COLLECTION_REVOKED = "COLLECTION_REVOKED"
        BOOKING_ACCEPTED = "BOOKING_ACCEPTED"
        BOOKING_REJECTED = "BOOKING_REJECTED"
        BOOKING_REQUESTED = "BOOKING_REQUESTED"
        FAQ_QUESTION = "FAQ_QUESTION"
        FAQ_ANSWERED = "FAQ_ANSWERED"
        FAQ_HIDDEN = "FAQ_HIDDEN"
        INVITE_REJECTED = "INVITE_REJECTED"
        MEMBER_LEFT = "MEMBER_LEFT"
        THING_REPORTED = "THING_REPORTED"
        # A member suggested somebody; the owner has to approve before anything
        # is sent. The two answers go back to the proposer — the decline with no
        # reason attached, deliberately.
        #
        # Three types, not two: APPROVED used to be an INVITE_PROPOSED carrying
        # `approved: True`, which meant one type addressed two audiences with
        # opposite meanings ("please decide" to the owner, "they said yes" to the
        # proposer) and no reader could tell them apart without inspecting the
        # payload. Rows written before this split still carry the flag, so the
        # inbox keeps reading it.
        INVITE_PROPOSED = "INVITE_PROPOSED"
        INVITE_PROPOSAL_APPROVED = "INVITE_PROPOSAL_APPROVED"
        INVITE_PROPOSAL_DECLINED = "INVITE_PROPOSAL_DECLINED"
        # The owner promoted/demoted a member's co-owner status. No email for
        # either — lightweight, in-app only (v1 simplification): gaining or
        # losing admin power over the group is worth a notice, not a campaign.
        PROMOTED_CO_OWNER = "PROMOTED_CO_OWNER"
        DEMOTED_CO_OWNER = "DEMOTED_CO_OWNER"
        # A member auto-confirmed an on-site reservation (RESERVE_THING) — a
        # notice to the owner, not a question (there is nothing to accept). The
        # cancelled variant reaches whichever party did *not* cancel.
        RESERVATION_MADE = "RESERVATION_MADE"
        RESERVATION_CANCELLED = "RESERVATION_CANCELLED"
        # A hold was accepted or rejected, and the record is for the team that
        # runs the thing — every manager plus whoever decided, never the
        # requester (their own copy is the BOOKING_ACCEPTED/REJECTED above).
        # A request is a question put to whoever runs the thing, and without
        # this its answer only reached the asker: a co-curator's inbox kept a
        # request the founder had already settled, and whoever decided had no
        # trace of their own call. It carries no question, and it is not good
        # or bad news for its readers — a trail, so it renders as info.
        BOOKING_DECIDED = "BOOKING_DECIDED"
        # An accepted order (ORDER_THING) was cancelled before its day, by whoever
        # ordered or by whoever runs the studio: a notice to the side that did not
        # cancel (the requester, or every manager bar the one who cancelled).
        ORDER_CANCELLED = "ORDER_CANCELLED"
        # Someone asks the holder of a booking of a shared thing to give it up: a
        # question, to the holder alone. Its answer (ceded, kept, or lapsed) goes back
        # to whoever asked as CEDE_ANSWERED (``payload.outcome``).
        CEDE_REQUESTED = "CEDE_REQUESTED"
        CEDE_ANSWERED = "CEDE_ANSWERED"
        # A shared thing was booked, or a booking of it cancelled, and the stretch is
        # the whole group's business: one notice to everyone with a seat in the pool bar
        # whoever made the change (the team gets this one instead of the team's own).
        # Informative: neither asks anything of its reader nor belongs to the team's
        # requests and reservations, which a plain member cannot open.
        ASSET_BOOKED = "ASSET_BOOKED"
        ASSET_FREED = "ASSET_FREED"
        # A swap. A move puts the turn on the reader, or ends it (agreed, rejected,
        # withdrawn, expired): SWAP_MOVE, ``payload.move``. One of its things is no longer
        # there to swap: SWAP_CLOSED, to each side that did not cause it. A thing that
        # changed hands is now the reader's, hidden: SWAP_YOURS, which offers to put it
        # back in the swap.
        SWAP_MOVE = "SWAP_MOVE"
        SWAP_CLOSED = "SWAP_CLOSED"
        SWAP_YOURS = "SWAP_YOURS"
        # Someone joined a group the reader runs (`_join_collection`, every door):
        # one per sign-up, to the founder and each co-curator, never to the one
        # joining. Joining is neither blocked nor approved; the team is told.
        MEMBER_JOINED = "MEMBER_JOINED"
        # The founder of a network hid one of an entity's things (the rescue
        # power): a notice to the thing's owner, who runs it and did not do it.
        THING_HIDDEN = "THING_HIDDEN"

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="inbox_notifications")
    type = models.CharField(max_length=32, choices=Type.choices)
    payload = models.JSONField(default=dict)
    created = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "in_app_notifications"
        ordering = ["-created"]

    # The notice types that ask their reader to do something: decide a request,
    # answer a question, approve a suggestion, look at a report. Everything else
    # only informs. A new type has to land in one of the two (a test holds it),
    # so "does this ask, or only tell?" is decided when the type is made.
    ACTION_NOTICE_TYPES = frozenset(
        {
            "BOOKING_REQUESTED",
            "FAQ_QUESTION",
            "INVITE_PROPOSED",
            "THING_REPORTED",
            "CEDE_REQUESTED",
            "SWAP_YOURS",
        }
    )

    @classmethod
    def informative_notices(cls, queryset=None):
        """The notices that only inform: neither ask for an action nor belong to the
        team's request and reservation group.

        The inbox folds these into one card once there are many
        (``DELETE /inbox/?group=info`` dismisses exactly this set).
        ``frontend/src/utils/inboxGroups.js`` mirrors the rule and
        ``frontend/src/test/inboxGroupParity.json`` holds the two together.
        """
        base = cls.objects.all() if queryset is None else queryset
        team = cls.team_booking_notices(base).values("pk")
        return base.exclude(type__in=cls.ACTION_NOTICE_TYPES).exclude(pk__in=team)

    @classmethod
    def team_booking_notices(cls, queryset=None):
        """The request and reservation notices that reach whoever **manages** them.

        These are the ones the inbox folds into a single summary card once there
        are many of them (``GET /inbox/`` lists them all; ``DELETE
        /inbox/?group=bookings`` dismisses exactly this set). The rule is by
        *who the copy is for*, read from what each producer writes:

        - ``BOOKING_REQUESTED``, ``BOOKING_DECIDED`` and ``RESERVATION_MADE`` only
          ever go to managers of the thing — the requester is excluded from all
          three on purpose;
        - ``RESERVATION_CANCELLED`` goes three ways: to each manager who didn't
          cancel (``cancelled_by_owner`` is ``False``) — the team's; to the
          member whose reservation a manager cancelled (``cancelled_by_owner``
          is ``True``) — theirs, and it links to their own page, not the team's;
          and a record for whoever cancelled (``by_you``), which names the
          member (``member_name``) when a manager cancelled somebody else's —
          the team's — and has none when the member cancelled their own — theirs.

        A copy that is for the person who *had* the reservation is not in this
        set: the summary card links to the team's bookings page, which is not
        theirs. ``frontend/src/utils/inboxGroups.js`` mirrors this rule, and
        ``frontend/src/test/inboxGroupParity.json`` holds the two together.
        """
        types = cls.Type
        team_types = Q(
            type__in=[types.BOOKING_REQUESTED, types.BOOKING_DECIDED, types.RESERVATION_MADE]
        )
        managers_copy = Q(payload__cancelled_by_owner=False)
        managers_own_trace = Q(payload__by_you=True, payload__has_key="member_name")
        cancelled = Q(type=types.RESERVATION_CANCELLED) & (managers_copy | managers_own_trace)
        base = cls.objects.all() if queryset is None else queryset
        return base.filter(team_types | cancelled)
