"""Swaps: asking for a thing in a swap collection and negotiating it, move by move.

Each move is one function, atomic, that locks the negotiation's row and checks — under
that lock — that it is still open and that it is the mover's turn, so two moves at once
never both count: the second finds the turn gone. A refusal is a ``SwapError`` carrying
its HTTP status and code, which the views answer with.
"""

from django.db import transaction
from django.utils import timezone

from core.models import Collection, SwapRequest, Thing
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
    return locked


def accept(swap, user):
    """Accept the offer on the table (whoever's turn it is, with an offer there: 400
    ``swap_nothing_offered`` without one). The swap is AGREED."""
    with transaction.atomic():
        locked, side = _locked_turn(swap, user)
        if not locked.offered.exists():
            raise SwapError(Refusal("Nothing has been offered yet.", "swap_nothing_offered"))
        return _settle(locked, side, "accept", SwapRequest.Status.AGREED)


def reject(swap, user):
    """Turn it down (whoever's turn it is): REJECTED."""
    with transaction.atomic():
        locked, side = _locked_turn(swap, user)
        return _settle(locked, side, "reject", SwapRequest.Status.REJECTED)


def withdraw(swap, user):
    """The asker withdraws, whenever, while it is open: WITHDRAWN."""
    with transaction.atomic():
        locked, side = _locked_turn(swap, user, any_time_side=SwapRequest.Turn.REQUESTER)
        if side != SwapRequest.Turn.REQUESTER:
            raise SwapError(Refusal("Only whoever asked can withdraw.", "not_allowed"), 403)
        return _settle(locked, side, "withdraw", SwapRequest.Status.WITHDRAWN)


def _settle(locked, side, move, status):
    _record(locked, side, move, locked.offered.values_list("code", flat=True))
    locked.status = status
    locked.moved_at = locked.closed_at = timezone.now()
    locked.save(update_fields=["status", "history", "moved_at", "closed_at"])
    return locked


def negotiating_thing_codes():
    """The codes of every thing in an OPEN negotiation — asked for, or on the table. Two
    queries, whatever the number of things being read."""
    open_swaps = SwapRequest.objects.filter(status=SwapRequest.Status.OPEN)
    asked = set(open_swaps.values_list("thing_id", flat=True))
    offered = set(
        SwapRequest.offered.through.objects.filter(
            swaprequest__status=SwapRequest.Status.OPEN
        ).values_list("thing_id", flat=True)
    )
    return asked | offered
