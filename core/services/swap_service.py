"""Swaps: asking for a thing in a swap collection and negotiating it, move by move.

Each move is one function, atomic, that locks the negotiation's row and checks — under
that lock — that it is still open and that it is the mover's turn, so two moves at once
never both count: the second finds the turn gone. A refusal is a ``SwapError`` carrying
its HTTP status and code, which the views answer with.
"""

from datetime import timedelta

from django.db import models, transaction
from django.utils import timezone

from core.models import RSVP, Collection, SwapRequest, Thing
from core.models.notification import InAppNotification
from core.models.transfer import ThingTransfer
from core.utils import Refusal


class SwapError(Exception):
    """A move refused: a ``Refusal`` (sentence, code, params) and the HTTP status."""

    def __init__(self, refusal, status_code=400):
        super().__init__(str(refusal))
        self.refusal = refusal
        self.status_code = status_code

    def as_body(self):
        body = {"error": str(self.refusal), "code": self.refusal.code}
        if self.refusal.params:
            body["params"] = self.refusal.params
        return body


def _swap_collection(thing):
    """The ACTIVE swap collection the thing lives in, or ``None``."""
    return next(
        (
            c
            for c in thing.collections.all()
            if c.kind == Collection.Kind.SWAP and c.status == Collection.Status.ACTIVE
        ),
        None,
    )


def is_member(collection, user):
    return collection.is_curator(user.code) or collection.invites.filter(code=user.code).exists()


def offerable_things(collection, user):
    """The asker's things they may put on the table: their own ACTIVE swap things in
    this collection."""
    return collection.things.filter(
        owner=user, status=Thing.Status.ACTIVE, type=Thing.Type.SWAP_THING
    ).order_by("created", "code")


def _record(swap, side, move, things=()):
    swap.history = [
        *swap.history,
        {"by": side, "move": move, "things": list(things), "at": timezone.now().isoformat()},
    ]


def request_swap(thing, requester, note=""):
    """Ask for ``thing``: a member of its swap who is not its owner and has at least one
    thing of their own on offer there (400 ``swap_nothing_to_offer``), with no other open
    negotiation of theirs for it (409 ``swap_already_open``). The owner's turn."""
    collection = _swap_collection(thing)
    if collection is None or thing.type != Thing.Type.SWAP_THING:
        raise SwapError(Refusal("This thing is not in a swap.", "swap_not_a_swap"))
    if not is_member(collection, requester):
        raise SwapError(
            Refusal("You need to be a member of this group to ask for this.", "not_a_member"),
            403,
        )
    if thing.owner_id == requester.code:
        raise SwapError(Refusal("Cannot request your own thing", "cannot_request_own_thing"))
    if not offerable_things(collection, requester).exists():
        raise SwapError(
            Refusal("Put something of yours in the swap first.", "swap_nothing_to_offer")
        )
    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)
        if locked.status != Thing.Status.ACTIVE:
            raise SwapError(Refusal("Thing is not available", "thing_unavailable"))
        if SwapRequest.objects.filter(
            thing=locked, requester=requester, status=SwapRequest.Status.OPEN
        ).exists():
            raise SwapError(
                Refusal("You are already negotiating this thing.", "swap_already_open"), 409
            )
        swap = SwapRequest(
            thing=locked,
            owner=locked.owner,
            requester=requester,
            collection=collection,
            note=note or "",
            turn=SwapRequest.Turn.OWNER,
        )
        _record(swap, SwapRequest.Turn.REQUESTER, "ask")
        swap.save()
    notify(swap, "ask", SwapRequest.Turn.REQUESTER)
    return swap


def _locked_turn(swap, user, *, any_time_side=None):
    """The negotiation re-read under its lock, refused unless it is open and it is
    ``user``'s turn (or ``user`` is ``any_time_side``, who may move whenever)."""
    locked = SwapRequest.objects.select_for_update().get(code=swap.code)
    if locked.status != SwapRequest.Status.OPEN:
        raise SwapError(Refusal("This swap is no longer open.", "swap_not_open"))
    side = locked.side_of(user.code)
    if side is None:
        raise SwapError(Refusal("Not yours.", "not_allowed"), 403)
    if side != locked.turn and side != any_time_side:
        raise SwapError(Refusal("It is the other side's turn.", "swap_not_your_turn"), 409)
    return locked, side


def offer(swap, user, thing_codes):
    """Propose (the owner, first) or counter (either side, in turn) one to three of the
    asker's own ACTIVE swap things in this collection (400 ``swap_offer_invalid``). The
    turn passes to the other side. The thing asked for is never part of an offer."""
    codes = list(dict.fromkeys(thing_codes or []))
    with transaction.atomic():
        locked, side = _locked_turn(swap, user)
        valid = set(
            offerable_things(locked.collection, locked.requester)
            .filter(code__in=codes)
            .values_list("code", flat=True)
        )
        if not 1 <= len(codes) <= SwapRequest.MAX_OFFERED or set(codes) != valid:
            raise SwapError(
                Refusal(
                    "Choose one to three of their things in this swap.",
                    "swap_offer_invalid",
                    max=SwapRequest.MAX_OFFERED,
                )
            )
        locked.offered.set(codes)
        locked.turn = (
            SwapRequest.Turn.REQUESTER if side == SwapRequest.Turn.OWNER else SwapRequest.Turn.OWNER
        )
        _record(locked, side, "offer", codes)
        locked.moved_at = timezone.now()
        locked.reminded_at = None
        locked.save(update_fields=["turn", "history", "moved_at", "reminded_at"])
    notify(locked, "offer", side)
    return locked


def accept(swap, user):
    """Accept the offer on the table (whoever's turn it is, with an offer there: 400
    ``swap_nothing_offered`` without one) and change the hands, in one transaction:

    1. every thing involved — the one asked for and the ones offered — is locked **in
       code order**, before the negotiation, so two crossing swaps (A asks for X
       offering Y, B for Y offering X) lock X and Y in the same order and never wait on
       each other in a circle;
    2. each must still be ACTIVE, in this swap and with the owner it had; if one is not,
       the negotiation is CLOSED and both sides told (``swap_service.close``) and
       nothing changes hands;
    3. the thing asked for goes to the asker, the ones offered to its owner, each with a
       ``ThingTransfer`` for good (no return date), and each enters **hidden** for its
       new owner, who is asked whether to put it back (``SWAP_YOURS``);
    4. every other OPEN negotiation over any of these things is CLOSED, its sides told.

    Returns the negotiation, AGREED or CLOSED."""
    codes = sorted({swap.thing_id, *swap.offered.values_list("code", flat=True)})
    closed_others = []
    with transaction.atomic():
        things = {code: Thing.objects.select_for_update().get(code=code) for code in codes}
        locked, side = _locked_turn(swap, user)
        offered = sorted(locked.offered.values_list("code", flat=True))
        if not offered:
            raise SwapError(Refusal("Nothing has been offered yet.", "swap_nothing_offered"))
        if sorted({locked.thing_id, *offered}) != codes:
            # The table changed between the read and the lock: that was a move, and the
            # turn went with it.
            raise SwapError(Refusal("It is the other side's turn.", "swap_not_your_turn"), 409)
        asked = things[locked.thing_id]
        given = [things[code] for code in offered]
        if not _still_swappable(locked, asked, given):
            _settle(locked, side, "accept", SwapRequest.Status.CLOSED)
            gone = True
        else:
            gone = False
            _change_hands(locked, asked, given)
            _settle(locked, side, "accept", SwapRequest.Status.AGREED)
            closed_others = _close_open(codes, exclude=locked.code)
    if gone:
        _tell_closed(locked, tell=(locked.owner, locked.requester))
        return locked
    for other in closed_others:
        _tell_closed(
            other,
            tell=[
                p
                for p in (other.owner, other.requester)
                if p.code not in (locked.owner_id, locked.requester_id)
            ],
        )
    notify(locked, "accept", side)
    _offer_to_put_back(asked, locked.requester, locked.collection)
    for thing in given:
        _offer_to_put_back(thing, locked.owner, locked.collection)
    return locked


def reject(swap, user):
    """Turn it down (whoever's turn it is): REJECTED."""
    with transaction.atomic():
        locked, side = _locked_turn(swap, user)
        _settle(locked, side, "reject", SwapRequest.Status.REJECTED)
    notify(locked, "reject", side)
    return locked


def withdraw(swap, user):
    """The asker withdraws, whenever, while it is open: WITHDRAWN."""
    with transaction.atomic():
        locked, side = _locked_turn(swap, user, any_time_side=SwapRequest.Turn.REQUESTER)
        if side != SwapRequest.Turn.REQUESTER:
            raise SwapError(Refusal("Only whoever asked can withdraw.", "not_allowed"), 403)
        _settle(locked, side, "withdraw", SwapRequest.Status.WITHDRAWN)
    notify(locked, "withdraw", side)
    return locked


def _settle(locked, side, move, status):
    _record(locked, side, move, locked.offered.values_list("code", flat=True))
    locked.status = status
    locked.moved_at = locked.closed_at = timezone.now()
    locked.save(update_fields=["status", "history", "moved_at", "closed_at"])
    return locked


def negotiating_thing_codes(collection=None):
    """The codes of every thing in an OPEN negotiation — asked for, or on the table. Two
    queries, whatever the number of things being read. With a ``collection``, only that
    swap's negotiations are read (a collection's page needs no other); without one,
    every open negotiation of the instance."""
    open_swaps = SwapRequest.objects.filter(status=SwapRequest.Status.OPEN)
    offered = SwapRequest.offered.through.objects.filter(
        swaprequest__status=SwapRequest.Status.OPEN
    )
    if collection is not None:
        open_swaps = open_swaps.filter(collection=collection)
        offered = offered.filter(swaprequest__collection=collection)
    asked = set(open_swaps.values_list("thing_id", flat=True))
    return asked | set(offered.values_list("thing_id", flat=True))


def _still_swappable(swap, asked, given):
    """Every thing still there to swap: ACTIVE, in the swap, with the owner it had."""
    in_swap = set(
        swap.collection.things.filter(code__in=[asked.code, *[t.code for t in given]]).values_list(
            "code", flat=True
        )
    )
    return (
        asked.status == Thing.Status.ACTIVE
        and asked.owner_id == swap.owner_id
        and all(t.status == Thing.Status.ACTIVE and t.owner_id == swap.requester_id for t in given)
        and in_swap == {asked.code, *[t.code for t in given]}
    )


def _change_hands(swap, asked, given):
    today = timezone.localdate()
    for thing, giver, taker in [(asked, swap.owner, swap.requester)] + [
        (t, swap.requester, swap.owner) for t in given
    ]:
        thing.owner = taker
        # It enters hidden for its new owner, who decides whether it goes back in.
        thing.status = Thing.Status.INACTIVE
        thing.save(update_fields=["owner", "status"])
        ThingTransfer.objects.create(
            thing=thing, from_user=giver, to_user=taker, lent_date=today, returned_date=None
        )


def _close_open(codes, exclude=None):
    """CLOSE every OPEN negotiation over any of ``codes`` (asked for, or on the table),
    under their locks, and return them."""
    ids = set(
        SwapRequest.objects.filter(status=SwapRequest.Status.OPEN)
        .filter(models.Q(thing_id__in=codes) | models.Q(offered__code__in=codes))
        .exclude(code=exclude)
        .values_list("code", flat=True)
    )
    closed = []
    for code in sorted(ids):
        other = SwapRequest.objects.select_for_update().get(code=code)
        if other.status != SwapRequest.Status.OPEN:
            continue
        other.status = SwapRequest.Status.CLOSED
        other.moved_at = other.closed_at = timezone.now()
        other.save(update_fields=["status", "moved_at", "closed_at"])
        closed.append(
            SwapRequest.objects.select_related("thing", "owner", "requester", "collection").get(
                code=code
            )
        )
    return closed


def close_negotiations_of(thing_codes, *, actor=None):
    """A thing is hidden or deleted: every OPEN negotiation over it is CLOSED, and each
    side bar ``actor`` (who did it, and knows) is told it is no longer there to swap."""
    with transaction.atomic():
        closed = _close_open(list(thing_codes))
    for swap in closed:
        _tell_closed(
            swap,
            tell=[p for p in (swap.owner, swap.requester) if actor is None or p.code != actor.code],
        )
    return closed


def close_negotiations_with(user):
    """An account is about to be erased, and its negotiations go with it (both sides are
    CASCADE). Every OPEN one is CLOSED first, under its lock, and the other side is told
    it is no longer there to swap; whoever leaves is not. The notice carries no
    ``swap_code``: the negotiation will not be there to open."""
    with transaction.atomic():
        codes = sorted(
            SwapRequest.objects.filter(status=SwapRequest.Status.OPEN)
            .filter(models.Q(owner=user) | models.Q(requester=user))
            .values_list("code", flat=True)
        )
        closed = []
        for code in codes:
            swap = SwapRequest.objects.select_for_update().get(code=code)
            if swap.status != SwapRequest.Status.OPEN:
                continue
            swap.status = SwapRequest.Status.CLOSED
            swap.moved_at = swap.closed_at = timezone.now()
            swap.save(update_fields=["status", "moved_at", "closed_at"])
            closed.append(swap)
    for swap in closed:
        swap = SwapRequest.objects.select_related("thing", "owner", "requester", "collection").get(
            code=swap.code
        )
        other = swap.requester if swap.owner_id == user.code else swap.owner
        _tell_closed(swap, tell=[other], link=False)
    return closed


def _tell_closed(swap, *, tell, link=True):
    from core.services.email_service import send_swap_closed_email

    payload = {
        "thing_headline": swap.thing.headline,
        "thing_code": swap.thing_id,
        "swap_code": swap.code,
        "collection_code": swap.collection_id,
    }
    if not link:
        del payload["swap_code"]
    for person in tell:
        InAppNotification.objects.create(
            user=person,
            type=InAppNotification.Type.SWAP_CLOSED,
            payload=payload,
        )
        if person.email:
            send_swap_closed_email(person.email, swap.thing.headline, swap.collection)


def _offer_to_put_back(thing, new_owner, collection):
    """The thing is the reader's now, hidden: an email with a one-click link that puts it
    back in the swap (``SWAP_REPUBLISH``, POST only) and one to the thing, and a
    ``SWAP_YOURS`` notice with the same."""
    from core.services.email_service import send_swap_yours_email

    link = RSVP.objects.create(
        user_code=new_owner,
        user_email=new_owner.email,
        action=RSVP.Action.SWAP_REPUBLISH,
        target_code=thing.code,
    )
    InAppNotification.objects.create(
        user=new_owner,
        type=InAppNotification.Type.SWAP_YOURS,
        payload={
            "thing_headline": thing.headline,
            "thing_code": thing.code,
            "collection_code": collection.code,
            "collection_kind": collection.kind,
        },
    )
    if new_owner.email:
        send_swap_yours_email(new_owner.email, thing, collection, link.action_link())


def put_back(thing, user):
    """Put a thing that came by a swap back in it: ACTIVE again, by its owner only (403
    ``not_allowed``); one that is already ACTIVE is left as it is. The ``SWAP_YOURS``
    notice about it goes.

    Only a swap's thing, hidden or active (400 ``swap_not_a_swap`` for any other verb,
    400 ``thing_not_inactive`` for a swap thing in another state): this is no way to
    make, say, a gift with a request waiting ACTIVE again."""
    if thing.owner_id != user.code:
        raise SwapError(Refusal("Not yours.", "not_allowed"), 403)
    if thing.type != Thing.Type.SWAP_THING:
        raise SwapError(Refusal("This thing is not in a swap.", "swap_not_a_swap"))
    if thing.status not in (Thing.Status.INACTIVE, Thing.Status.ACTIVE):
        raise SwapError(Refusal("Thing is not inactive.", "thing_not_inactive"))
    if thing.status != Thing.Status.ACTIVE:
        thing.status = Thing.Status.ACTIVE
        thing.save(update_fields=["status"])
    InAppNotification.objects.filter(
        user=user, type=InAppNotification.Type.SWAP_YOURS, payload__thing_code=thing.code
    ).delete()
    RSVP.objects.filter(action=RSVP.Action.SWAP_REPUBLISH, target_code=thing.code).delete()
    return thing


# How long a negotiation waits for a move before it lapses, and so when whoever's turn
# it is gets reminded (the day before).
SWAP_EXPIRY_DAYS = 7


def notify(swap, move, mover_side=None):
    """Tell whoever a move concerns now, by email and a ``SWAP_MOVE`` notice: asking
    reaches the owner, an offer the side whose turn it is now, a rejection or a
    withdrawal the other side, an agreement and a lapse both sides, a reminder whose
    turn it is."""
    from core.services.email_service import send_swap_move_email

    swap = (
        SwapRequest.objects.select_related("thing", "owner", "requester", "collection")
        .prefetch_related("offered")
        .get(code=swap.code)
    )
    sides = {SwapRequest.Turn.OWNER: swap.owner, SwapRequest.Turn.REQUESTER: swap.requester}
    if move in ("accept", "expire"):
        readers = list(sides)
    elif move == "remind":
        readers = [swap.turn]
    else:
        readers = [s for s in sides if s != mover_side]
    for side in readers:
        reader = sides[side]
        other = sides[
            SwapRequest.Turn.REQUESTER if side == SwapRequest.Turn.OWNER else SwapRequest.Turn.OWNER
        ]
        InAppNotification.objects.create(
            user=reader,
            type=InAppNotification.Type.SWAP_MOVE,
            payload={
                "move": move,
                "swap_code": swap.code,
                "other_name": other.name,
                "thing_headline": swap.thing.headline,
                "thing_code": swap.thing_id,
                "things": [t.headline for t in swap.offered_in_order()],
            },
        )
        if reader.email:
            send_swap_move_email(reader.email, swap, move, reader_side=side, other_name=other.name)


def expire_swaps(now=None):
    """Lapse every OPEN negotiation with no move in ``SWAP_EXPIRY_DAYS`` (EXPIRED), and
    tell both sides. Returns how many."""
    now = now or timezone.now()
    cutoff = now - timedelta(days=SWAP_EXPIRY_DAYS)
    lapsed = []
    for code in SwapRequest.objects.filter(
        status=SwapRequest.Status.OPEN, moved_at__lte=cutoff
    ).values_list("code", flat=True):
        with transaction.atomic():
            swap = SwapRequest.objects.select_for_update().get(code=code)
            if swap.status != SwapRequest.Status.OPEN or swap.moved_at > cutoff:
                continue
            swap.status = SwapRequest.Status.EXPIRED
            swap.closed_at = now
            swap.save(update_fields=["status", "closed_at"])
        lapsed.append(swap)
    for swap in lapsed:
        notify(swap, "expire")
    return len(lapsed)


def remind_swaps(now=None):
    """Remind whoever's turn it is, once a turn, of an OPEN negotiation that lapses within
    a day (no move for ``SWAP_EXPIRY_DAYS - 1`` days). A move clears ``reminded_at``, so
    the next turn can be reminded again. Returns how many."""
    now = now or timezone.now()
    due = now - timedelta(days=SWAP_EXPIRY_DAYS - 1)
    claimed = []
    for code in SwapRequest.objects.filter(
        status=SwapRequest.Status.OPEN, moved_at__lte=due, reminded_at__isnull=True
    ).values_list("code", flat=True):
        # Claimed with one conditional update: two runs at once remind once.
        if SwapRequest.objects.filter(code=code, reminded_at__isnull=True).update(reminded_at=now):
            claimed.append(SwapRequest.objects.get(code=code))
    for swap in claimed:
        notify(swap, "remind")
    return len(claimed)
