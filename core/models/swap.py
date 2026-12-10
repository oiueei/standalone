"""SwapRequest — a negotiation over a thing in a swap collection.

A member wants another member's thing (``thing``). Whoever owns it chooses from one to
three of the asker's own things in the same swap (``offered``), and from there each side
in turn accepts, rejects or counters with another set of the asker's things, as many
times as it takes. Accepting changes the hands (``swap_service.accept_swap``); the asker
may withdraw at any time. Only the two sides ever see a negotiation.
"""

from django.db import models
from django.utils import timezone

from core.utils import generate_id


class SwapRequest(models.Model):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        AGREED = "AGREED", "Agreed"
        REJECTED = "REJECTED", "Rejected"
        WITHDRAWN = "WITHDRAWN", "Withdrawn"
        EXPIRED = "EXPIRED", "Expired"
        # One of the things is no longer there to swap (hidden, deleted, swapped away).
        CLOSED = "CLOSED", "Closed"

    class Turn(models.TextChoices):
        OWNER = "OWNER", "Owner"
        REQUESTER = "REQUESTER", "Requester"

    # Each side of a negotiation, as `history` records who moved.
    MAX_OFFERED = 3

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    thing = models.ForeignKey(
        "Thing", on_delete=models.CASCADE, to_field="code", related_name="swap_requests"
    )
    # Its owner when the negotiation began: whoever is asked, and who gives it.
    owner = models.ForeignKey(
        "User", on_delete=models.CASCADE, to_field="code", related_name="swaps_asked_of"
    )
    requester = models.ForeignKey(
        "User", on_delete=models.CASCADE, to_field="code", related_name="swaps_asked"
    )
    collection = models.ForeignKey(
        "Collection", on_delete=models.CASCADE, to_field="code", related_name="swap_requests"
    )
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.OPEN)
    turn = models.CharField(max_length=9, choices=Turn.choices, default=Turn.OWNER)
    # The offer on the table: one to three of the asker's own things in this swap.
    offered = models.ManyToManyField("Thing", blank=True, related_name="swap_offers")
    # Whatever the asker wrote when asking (optional).
    note = models.CharField(max_length=512, blank=True, default="")
    # One entry per move: ``{"by": "OWNER"|"REQUESTER", "move": "ask"|"offer"|"accept"|
    # "reject"|"withdraw", "things": [codes], "at": ISO}``.
    history = models.JSONField(default=list, blank=True)
    created = models.DateTimeField(default=timezone.now)
    # When the last move was made, and when whoever's turn it is was reminded of it.
    moved_at = models.DateTimeField(default=timezone.now)
    reminded_at = models.DateTimeField(null=True, blank=True)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        app_label = "core"
        db_table = "swap_requests"
        indexes = [
            models.Index(fields=["thing"], name="swap_thing_idx"),
            models.Index(fields=["requester"], name="swap_requester_idx"),
            models.Index(fields=["status"], name="swap_status_idx"),
        ]

    def __str__(self):
        return f"Swap {self.code} for {self.thing_id} ({self.status})"

    def offered_in_order(self):
        """What is on the table, by code: the page, the emails and the notices list it
        the same way every time (a many-to-many has no order of its own). Sorted in
        Python so a prefetched ``offered`` is not queried again."""
        return sorted(self.offered.all(), key=lambda thing: thing.code)

    def side_of(self, user_code):
        """``OWNER`` / ``REQUESTER`` for the two sides, ``None`` for anyone else."""
        if user_code == self.owner_id:
            return self.Turn.OWNER
        if user_code == self.requester_id:
            return self.Turn.REQUESTER
        return None

    def whose_turn(self):
        """The user whose turn it is."""
        return self.owner if self.turn == self.Turn.OWNER else self.requester
