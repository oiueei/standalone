"""Google Calendar: the REST client a collection's calendar link talks through.

A curator connects their own Google account to a collection; OIUEEI creates a calendar
for it there and keeps the collection's reservations in it. This module is the whole of
what OIUEEI says to Google: OAuth (the consent URL, exchanging the code, refreshing an
access token, revoking) and Calendar v3 (create a calendar, put and delete an event),
through ``requests`` against the documented REST endpoints, with no client library.

**Off unless configured.** Without ``GOOGLE_CALENDAR_CLIENT_ID`` and
``GOOGLE_CALENDAR_CLIENT_SECRET`` the feature does not exist (``google_calendar_enabled``).

**One permission:** ``calendar.app.created``, which reaches only the calendars this app
created — never the rest of the person's calendar.

Every failure is a ``GoogleCalendarError`` carrying ``retryable``: a timeout, a dropped
connection, a 429 or a 5xx is worth another try on the next pass; anything else is not.
``reason`` is Google's own word for it when it gave one (``invalid_grant`` is a token
that no longer works: revoked from the Google account, or expired).
"""

import hashlib

import requests
from django.conf import settings

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
CALENDAR_API = "https://www.googleapis.com/calendar/v3"
SCOPE = "https://www.googleapis.com/auth/calendar.app.created"
TIMEOUT = 10


class GoogleCalendarError(Exception):
    """A call to Google that did not do what it was asked."""

    def __init__(self, message, *, retryable, reason="", status=None):
        super().__init__(message)
        self.retryable = retryable
        self.reason = reason
        self.status = status


def google_calendar_enabled():
    """Whether this deployment configured a Google OAuth client (the feature's switch)."""
    return bool(settings.GOOGLE_CALENDAR_CLIENT_ID and settings.GOOGLE_CALENDAR_CLIENT_SECRET)


def event_id(link_code, booking_code):
    """The id an event takes in Google: stable per link and reservation, so a second put
    updates the same event. Hex, which is within the 0-9a-v Google accepts."""
    return hashlib.sha1(f"{link_code}:{booking_code}".encode()).hexdigest()


def _call(method, url, **kwargs):
    """One request; a ``GoogleCalendarError`` for anything that is not a success."""
    try:
        response = requests.request(method, url, timeout=TIMEOUT, **kwargs)
    except (requests.Timeout, requests.ConnectionError) as exc:
        raise GoogleCalendarError(f"Google did not answer: {exc}", retryable=True) from exc
    if response.ok:
        return response
    reason = ""
    try:
        body = response.json()
        error = body.get("error")
        reason = error if isinstance(error, str) else (error or {}).get("status", "")
    except ValueError:
        pass
    retryable = response.status_code == 429 or response.status_code >= 500
    raise GoogleCalendarError(
        f"Google answered {response.status_code} {reason}".strip(),
        retryable=retryable,
        reason=reason,
        status=response.status_code,
    )


def auth_url(state):
    """Where to send a curator to give OIUEEI access to their Google Calendar."""
    request = requests.Request(
        "GET",
        AUTH_URL,
        params={
            "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
            "redirect_uri": settings.GOOGLE_CALENDAR_REDIRECT_URI,
            "response_type": "code",
            "scope": SCOPE,
            # Offline and a consent screen every time: that is what returns a refresh
            # token, also to someone who connected before.
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "false",
            "state": state,
        },
    )
    return request.prepare().url


def exchange_code(code):
    """The tokens Google gives for the code it sent back: ``{refresh_token, access_token}``."""
    data = _call(
        "POST",
        TOKEN_URL,
        data={
            "code": code,
            "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
            "client_secret": settings.GOOGLE_CALENDAR_CLIENT_SECRET,
            # The same URI as the consent URL, character for character: Google checks it.
            "redirect_uri": settings.GOOGLE_CALENDAR_REDIRECT_URI,
            "grant_type": "authorization_code",
        },
    ).json()
    if not data.get("refresh_token") or not data.get("access_token"):
        raise GoogleCalendarError("Google gave no refresh token.", retryable=False)
    return {"refresh_token": data["refresh_token"], "access_token": data["access_token"]}


def access_token(refresh_token):
    """A fresh access token for a refresh token."""
    data = _call(
        "POST",
        TOKEN_URL,
        data={
            "refresh_token": refresh_token,
            "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
            "client_secret": settings.GOOGLE_CALENDAR_CLIENT_SECRET,
            "grant_type": "refresh_token",
        },
    ).json()
    if not data.get("access_token"):
        raise GoogleCalendarError("Google gave no access token.", retryable=True)
    return data["access_token"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def create_calendar(token, name):
    """Create a calendar in the person's account; its id."""
    response = _call(
        "POST",
        f"{CALENDAR_API}/calendars",
        headers=_auth(token),
        json={"summary": name, "timeZone": settings.TIME_ZONE},
    )
    return response.json()["id"]


def calendar_exists(token, calendar_id):
    """Whether the calendar is still there (a person may delete it from Google)."""
    try:
        _call("GET", f"{CALENDAR_API}/calendars/{calendar_id}", headers=_auth(token))
    except GoogleCalendarError as exc:
        if exc.retryable:
            raise
        return False
    return True


def _event_body(event_code, fields):
    """Calendar v3's shape of an event, from ``calendar_export_service.event_fields``."""
    if fields["all_day"]:
        start = {"date": fields["start"].isoformat()}
        end = {"date": fields["end"].isoformat()}
    else:
        start = {"dateTime": fields["start"].strftime("%Y-%m-%dT%H:%M:%SZ")}
        end = {"dateTime": fields["end"].strftime("%Y-%m-%dT%H:%M:%SZ")}
    body = {
        "id": event_code,
        "summary": fields["summary"],
        "description": fields["description"],
        "start": start,
        "end": end,
        "status": "cancelled" if fields["cancelled"] else "confirmed",
    }
    if fields["location"]:
        body["location"] = fields["location"]
    return body


def put_event(token, calendar_id, event_code, fields):
    """Put one event: insert it, and when Google already has that id (409), update it."""
    body = _event_body(event_code, fields)
    events = f"{CALENDAR_API}/calendars/{calendar_id}/events"
    try:
        _call("POST", events, headers=_auth(token), json=body)
    except GoogleCalendarError as exc:
        if exc.status != 409:
            raise
        _call("PUT", f"{events}/{event_code}", headers=_auth(token), json=body)


def delete_event(token, calendar_id, event_code):
    """Take one event out. One Google no longer has (404, 410) is already done."""
    try:
        _call(
            "DELETE",
            f"{CALENDAR_API}/calendars/{calendar_id}/events/{event_code}",
            headers=_auth(token),
        )
    except GoogleCalendarError as exc:
        if exc.status in (404, 410):
            return
        raise


def revoke(refresh_token):
    """Tell Google the token is no longer wanted."""
    _call("POST", REVOKE_URL, data={"token": refresh_token})
