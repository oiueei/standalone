"""
Account erasure (right to be forgotten).

One function, `delete_account`, because the schema already says almost
everything: the map of what dies, what survives anonymised, and what was never
identifying in the first place is encoded in the FK `on_delete` rules, and the
stored files follow via the `post_delete` handlers in `asset_cleanup.py`.
This module exists so that map is written down in one place and the views stay
thin.

What `user.delete()` cascades away (CASCADE):
- Their collections — and with them the `collection_things` / `collection_invites`
  M2M rows. Things *inside* that belong to other members survive (only the M2M
  row dies); the collection page itself is gone.
- Their things — everywhere, including ones they added to other people's
  COMMUNITY collections. Ownership is the only test: no thing type transfers
  it, so a thing someone *received* is still the giver's row and stays put
  (its `ThingTransfer` hop survives anonymised, below). Each thing drags its
  own FAQs, transfers and bookings with it.
- Their bookings (both sides), RSVPs, in-app notifications and daily-activity
  rows.
- Their swap negotiations (`SwapRequest.owner` / `requester`, both sides). Before
  the delete, every OPEN one is CLOSED and its other side told — notice and email,
  as when a thing is no longer there to swap (`swap_service.close_negotiations_with`);
  whoever leaves is not.

What survives, anonymised (SET_NULL):
- FAQ questions they asked on *other people's* things (`FAQ.questioner`) — the
  answer is knowledge about the thing; the name is not. Rendered as
  "former member" by the frontend.
- Their hops in *other people's* things' journeys (`ThingTransfer.from_user` /
  `to_user`) — the handoff happened; the name goes.
- `Report` rows they filed (already SET_NULL — moderation log).

What was never identifying:
- The `Event` analytics log stores 6-char code snapshots, not FKs, and is never
  exposed to users (DESIGN §9). The codes stop resolving to anyone the moment
  the row below is gone.

Stored files: the `post_delete` handlers delete the profile photo and every
thumbnail/gallery/welcome-doc of the cascaded rows, on commit.
"""

import logging

from django.db import transaction

from core.services.deletion_events import deleting_as

security_logger = logging.getLogger("security")


def delete_account(user):
    """Erase a user account, immediately and irreversibly.

    Returns the (now dangling) user code, for the caller's logging.
    """
    from core.services.swap_service import close_negotiations_with

    user_code = user.code
    close_negotiations_with(user)
    with transaction.atomic(), deleting_as(user):
        user.delete()
    security_logger.info(f"Account {user_code} deleted (user-requested erasure)")
    return user_code
