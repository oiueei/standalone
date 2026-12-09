"""The team that runs a thing, without a query per collection.

``Thing.managers()`` and ``Thing.can_manage()`` walk every collection the thing
sits in, reading each one's owner and co-curators. Prefetched with
``managers_ready_collections`` they cost nothing; without it each collection
costs its own owner and co-owners queries, and a notice fanned out to the team
grows with the number of groups the thing lives in.

Lives in ``services`` rather than ``views`` because the booking service needs it
too (a service never imports from a view) and the views import it from here.
"""

from django.db.models import Prefetch, prefetch_related_objects


def managers_ready_collections():
    """The collection queryset that makes ``Thing.managers()`` (and
    ``can_manage``) fire **nothing** once prefetched: each collection with its
    ``owner`` selected — the fan-out reads ``c.owner`` per collection, and a
    plain ``prefetch_related("collections")`` would cost one owner query per
    collection — and its ``co_owners`` prefetched.

    Used as ``Prefetch("collections", queryset=managers_ready_collections())``
    by the notice fan-outs (a FAQ question, its answer or hiding, a hold request
    and its decision, a reservation made or cancelled), so a thing in many
    collections costs no query per collection to notify the whole team that
    runs it.
    """
    from core.models.collection import Collection

    return Collection.objects.select_related("owner").prefetch_related("co_owners")


def pool_group(thing):
    """Everyone with a seat in the pool(s) a shared thing sits in, in one query:
    each pool's members, its co-curators and its founder, plus the thing's owner.

    The people a booking of the thing concerns — it takes the stretch from all of
    them. Returns ``(users, collection)``: the users and the first pool the thing is
    in (the one a notice links through; ``None`` when it sits in no pool). Reads the
    thing's ``collections`` (a prefetch of them is used when there is one).
    """
    from django.db.models import Q

    from core.models.collection import Collection
    from core.models.user import User

    pools = [c for c in thing.collections.all() if c.kind == Collection.Kind.POOL]
    if not pools:
        return [], None
    ids = [c.pk for c in pools]
    users = User.objects.filter(
        Q(code=thing.owner_id)
        | Q(invited_to_collections__in=ids)
        | Q(co_owned_collections__in=ids)
        | Q(owned_collections__in=ids)
    ).distinct()
    return list(users), pools[0]


def load_team(thing):
    """Make ``thing.managers()`` free on this instance, whatever loaded it.

    A no-op when the caller already prefetched ``collections`` (Django only
    fetches what an instance has not got), so a view that did its own prefetch
    pays nothing here, and one that did not still pays a constant two queries
    instead of a few per collection. Returns ``thing`` for chaining.
    """
    prefetch_related_objects(
        [thing], Prefetch("collections", queryset=managers_ready_collections())
    )
    return thing


def drop_team_notices_of(user, collection):
    """Take out of ``user``'s inbox the team notices of ``collection`` they no
    longer have any business with, because they have just stopped running it.

    A request, its decision and a reservation made reach whoever manages the
    thing (``InAppNotification.team_booking_notices``). Demoted from co-curator —
    or removed from the group, which removes the role too — a person kept those
    notices on screen, still asking them to decide what the server would now
    refuse ("New request — Lolioctupus asked for…" in the inbox
    of someone just demoted). So they go, and only they, and only this
    collection's:

    - **only theirs** (``user``) and **only this collection's**
      (``payload.collection_code``);
    - **not what is theirs as a person** — their own requests, the
      ``DEMOTED_CO_OWNER`` that tells them what happened, group messages: none of
      those is a team notice, so they are never selected;
    - **not about a thing they still run.** A COMMUNITY member who contributed a
      thing is its manager whatever their role in the group; a thing in two
      collections is still theirs to decide if they curate the other one. The
      notice about it still asks for something they can do, so it stays.

    ``INVITE_PROPOSED`` goes too: a recommendation is put to the whole team and
    nobody who no longer runs the group can decide it (the old record kept for a
    proposer, which carries ``approved``, is not a question and stays).

    ``FAQ_QUESTION`` is handled the same way: it is a question put to the team, and
    its payload carries the collection since it was written with one. Its thing
    comes from the FAQ (``faq_code``). A question written before the payload
    carried a collection has no ``collection_code`` and stays. Call it after the
    role has been removed, so ``can_manage`` sees the new state. Returns how many
    notices went.
    """
    from core.models import FAQ, Thing
    from core.models.notification import InAppNotification

    mine = InAppNotification.objects.filter(user=user, payload__collection_code=collection.code)
    notices = list(InAppNotification.team_booking_notices(mine))
    questions = list(mine.filter(type=InAppNotification.Type.FAQ_QUESTION))
    # A recommendation put to the team: nobody who has stopped running the group
    # can decide it, and it concerns no thing they could still manage. (An
    # INVITE_PROPOSED carrying ``approved`` is the old record kept for the
    # proposer, not a question: it stays.)
    # Told apart in Python: an ``exclude(payload__approved=True)`` on a JSON key
    # the payload does not have is NULL in SQL, and drops the very rows wanted.
    proposals = [
        n
        for n in mine.filter(type=InAppNotification.Type.INVITE_PROPOSED)
        if not n.payload.get("approved")
    ]
    if not notices and not questions and not proposals:
        return 0
    thing_of_faq = dict(
        FAQ.objects.filter(code__in=[q.payload.get("faq_code") for q in questions]).values_list(
            "code", "thing_id"
        )
    )

    def thing_code(n):
        if n.type == InAppNotification.Type.FAQ_QUESTION:
            return thing_of_faq.get(n.payload.get("faq_code"))
        return n.payload.get("thing_code")

    notices += questions
    codes = {thing_code(n) for n in notices} - {None, ""}
    still_run = {
        thing.code
        for thing in Thing.objects.filter(code__in=codes).prefetch_related(
            Prefetch("collections", queryset=managers_ready_collections())
        )
        if thing.can_manage(user.code)
    }
    doomed = [n.pk for n in notices if thing_code(n) not in still_run]
    doomed += [n.pk for n in proposals]
    InAppNotification.objects.filter(pk__in=doomed).delete()
    return len(doomed)
