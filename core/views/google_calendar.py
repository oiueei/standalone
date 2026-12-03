"""Connecting, syncing and disconnecting a curator's Google Calendar for a collection.

Every endpoint is a 404 while the deployment has not configured Google
(``google_calendar_enabled``), and the collection ones are for its curators only
(``require_collection_curator``). The link is always **the reader's own**: one
curator never sees or changes another's.

The OAuth round trip carries a ``state`` signed with ``TimestampSigner`` (10 minutes)
holding the user, the collection and a nonce; the callback refuses one that is
expired, tampered with or not the signed-in person's, and redirects back to the
collection's page with ``?error=<code>`` without saving anything.
"""

import logging
import secrets
import time

from django.core import signing
from django.db import transaction
from django.http import Http404, HttpResponseRedirect
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django_ratelimit.decorators import ratelimit
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import Collection
from core.models.google_calendar import GoogleCalendarLink
from core.services import google_calendar_service as gc
from core.services.email_service import resolve_email_language
from core.utils import resolve_localized
from core.views._helpers import require_collection_curator

logger = logging.getLogger(__name__)

STATE_SALT = "google-calendar-connect"
STATE_MAX_AGE = 10 * 60
SYNC_RATE = "6/h"
NOT_A_CURATOR = "Only the owner or a co-owner can connect a Google calendar"
# A sync run inside a web request stops at whichever of these comes first; whatever is
# left is done by `sync_google_calendars`, every 10 minutes. A call to Google that writes
# (an event put or deleted) usually takes well under a second, so 20 of them are a
# moment, but each may take up to the client's 10-second timeout: 20 is not what keeps
# the request inside the router's 30 seconds. The time limit is: no call is started once
# 15 seconds of the request have gone, so the worst case is 15 plus one call of 10.
INLINE_SYNC_MAX_CALLS = 20
INLINE_SYNC_SECONDS = 15


def _require_enabled():
    if not gc.google_calendar_enabled():
        raise Http404


def _curated(request, collection_code):
    """The collection and a 403 Response (or None) for a reader who does not curate it."""
    collection = get_object_or_404(Collection, code=collection_code)
    return collection, require_collection_curator(collection, request.user.code, NOT_A_CURATOR)


def _link_status(link):
    return {
        "enabled": True,
        "connected": link is not None,
        "status": link.status if link else None,
        "connected_at": link.connected_at if link else None,
        "last_synced_at": link.last_synced_at if link else None,
    }


def _page(collection, query):
    """Back to the collection's own Google Calendar page, in the app."""
    return HttpResponseRedirect(f"{collection.path()}/google-calendar?{query}")


class GoogleCalendarStatusView(APIView):
    """
    GET    /api/v1/collections/{code}/google-calendar/ — the reader's link, if any.
    DELETE /api/v1/collections/{code}/google-calendar/ — revoke and forget it.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request, collection_code):
        _require_enabled()
        collection, denied = _curated(request, collection_code)
        if denied:
            return denied
        link = GoogleCalendarLink.objects.filter(collection=collection, user=request.user).first()
        return Response(_link_status(link))

    def delete(self, request, collection_code):
        _require_enabled()
        collection, denied = _curated(request, collection_code)
        if denied:
            return denied
        link = GoogleCalendarLink.objects.filter(collection=collection, user=request.user).first()
        if link is not None:
            try:
                gc.revoke(link.opened_refresh_token())
            except gc.GoogleCalendarError:
                # Forgotten here whatever Google says: the person asked to disconnect.
                logger.info("Google refused to revoke the token of link %s", link.code)
            link.delete()
        return Response(status=204)


class GoogleCalendarConnectView(APIView):
    """POST /api/v1/collections/{code}/google-calendar/connect/ — ``{url}`` to send them to."""

    permission_classes = [IsAuthenticated]

    def post(self, request, collection_code):
        _require_enabled()
        collection, denied = _curated(request, collection_code)
        if denied:
            return denied
        state = signing.TimestampSigner(salt=STATE_SALT).sign_object(
            {"u": request.user.code, "c": collection.code, "n": secrets.token_urlsafe(12)}
        )
        return Response({"url": gc.auth_url(state)})


class GoogleCalendarSyncView(APIView):
    """POST /api/v1/collections/{code}/google-calendar/sync/ — sync the reader's link now."""

    permission_classes = [IsAuthenticated]

    @method_decorator(ratelimit(key="user", rate=SYNC_RATE, method="POST", block=True))
    def post(self, request, collection_code):
        deadline = time.monotonic() + INLINE_SYNC_SECONDS
        _require_enabled()
        collection, denied = _curated(request, collection_code)
        if denied:
            return denied
        link = get_object_or_404(GoogleCalendarLink, collection=collection, user=request.user)
        result = gc.sync_link(link, max_calls=INLINE_SYNC_MAX_CALLS, deadline=deadline)
        link.refresh_from_db()
        return Response(
            {**_link_status(link), "error": result["error"], "partial": result["partial"]}
        )


def _calendar_name(collection):
    lang = resolve_email_language(collection=collection)
    return f"OIUEEI · {resolve_localized(collection.headline, lang)}"


class GoogleCalendarCallbackView(APIView):
    """
    GET /api/v1/google-calendar/callback/?code&state — where Google sends the curator back.

    Checks the state and that the signed-in person is the one it was signed for,
    exchanges the code, creates the calendar (a reconnection keeps the one it had while
    it still exists), saves the link and runs a first sync, capped at
    ``INLINE_SYNC_MAX_CALLS`` calls and ``INLINE_SYNC_SECONDS`` from the start of the
    request (a failure there does not undo the connection; what
    the cap leaves out arrives with the next scheduled pass). Redirects to
    ``/{kind}/{code}/google-calendar`` with ``?connected=1``, or ``?error=<code>``. Open
    to anyone so that a browser with no session is sent back to a page rather than shown
    a 401 body; the state names who may finish it.
    """

    permission_classes = [AllowAny]

    def get(self, request):
        # From the start of the request: the code exchange and the calendar's creation
        # spend part of the same 30 seconds the first sync has to fit in.
        deadline = time.monotonic() + INLINE_SYNC_SECONDS
        _require_enabled()
        try:
            state = signing.TimestampSigner(salt=STATE_SALT).unsign_object(
                request.GET.get("state", ""), max_age=STATE_MAX_AGE
            )
        except signing.BadSignature:
            return HttpResponseRedirect("/?google_calendar_error=state")
        collection = Collection.objects.filter(code=state.get("c")).first()
        if collection is None:
            return HttpResponseRedirect("/?google_calendar_error=state")
        user_code = request.user.code if request.user.is_authenticated else None
        if state.get("u") != user_code or not collection.is_curator(user_code):
            return _page(collection, "error=state")
        if request.GET.get("error") or not request.GET.get("code"):
            return _page(collection, "error=denied")

        try:
            tokens = gc.exchange_code(request.GET["code"])
            link = GoogleCalendarLink.objects.filter(
                collection=collection, user=request.user
            ).first()
            keep_calendar = link is not None and gc.calendar_exists(
                tokens["access_token"], link.calendar_id
            )
            calendar_id = (
                link.calendar_id
                if keep_calendar
                else gc.create_calendar(tokens["access_token"], _calendar_name(collection))
            )
        except gc.GoogleCalendarError:
            logger.warning("Connecting a Google calendar failed for %s", collection.code)
            return _page(collection, "error=google")

        # The emptied ledger and the link saved together: a ledger emptied for a link
        # still pointing at the old calendar would put every event again into it.
        with transaction.atomic():
            if link is None:
                link = GoogleCalendarLink(collection=collection, user=request.user)
            elif not keep_calendar:
                # A new calendar holds none of what the old one did.
                link.events.all().delete()
            link.keep_refresh_token(tokens["refresh_token"])
            link.calendar_id = calendar_id
            link.status = GoogleCalendarLink.Status.OK
            link.save()

        try:
            gc.sync_link(link, max_calls=INLINE_SYNC_MAX_CALLS, deadline=deadline)
        except Exception:  # noqa: BLE001 — connected all the same; the next pass retries
            logger.exception("First Google Calendar sync failed for link %s", link.code)
        return _page(collection, "connected=1")
