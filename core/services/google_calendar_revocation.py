"""Revoke a Google token whenever its calendar link is deleted, whichever way it goes.

A ``GoogleCalendarLink`` goes when its curator disconnects, when the sync drops a link
whose user no longer runs the collection, and **in cascade** when the account or the
collection is deleted. Forgetting the token is not enough: Google keeps it alive, and
the app would keep its access to that calendar until somebody revoked it by hand. So
the one place that revokes is a ``pre_delete`` receiver on the model (wired in
``core.apps.CoreConfig.ready``), which Django sends for a cascade too.

The receiver opens the token (one that cannot be opened is left alone) and revokes it
**on commit**: a rolled-back delete revokes nothing. Only while the deployment has
Google configured (``google_calendar_enabled``). A refusal or a network failure is
logged with the link's code, never the token, and stops nothing: the link is already
gone.

Revoking waits up to ``TIMEOUT`` seconds per token, and deleting a collection can take
several links with it, so with ``EMAIL_SEND_ASYNC`` (production) the tokens go to one
daemon thread that drains them all; elsewhere (tests) each is revoked in line.
"""

import logging
import threading

from django.conf import settings
from django.db import transaction
from django.db.models.signals import pre_delete
from django.dispatch import receiver

from core.models.google_calendar import GoogleCalendarLink
from core.services import google_calendar_service as gc

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_pending = []
_draining = False


def _revoke(link_code, token):
    try:
        gc.revoke(token)
    except Exception:
        # The token stays out of the log: only the link it belonged to is named.
        logger.info("Google did not revoke the token of deleted link %s", link_code)


def _drain():
    global _draining
    while True:
        with _lock:
            if not _pending:
                _draining = False
                return
            link_code, token = _pending.pop(0)
        _revoke(link_code, token)


def _enqueue(link_code, token):
    """Hand a token to the one thread that revokes, starting it if it is not running."""
    global _draining
    with _lock:
        _pending.append((link_code, token))
        if _draining:
            return
        _draining = True
    threading.Thread(target=_drain, daemon=True).start()


@receiver(pre_delete, sender=GoogleCalendarLink, dispatch_uid="google_calendar.revoke")
def _revoke_on_delete(sender, instance, **kwargs):
    if not gc.google_calendar_enabled():
        return
    token = instance.opened_refresh_token()
    if not token:
        return
    link_code = instance.code
    if getattr(settings, "EMAIL_SEND_ASYNC", False):
        transaction.on_commit(lambda: _enqueue(link_code, token))
    else:
        transaction.on_commit(lambda: _revoke(link_code, token))
