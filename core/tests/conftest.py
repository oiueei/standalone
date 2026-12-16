"""
Pytest fixtures for OIUEEI tests.
"""

import logging
from datetime import UTC, datetime

import pytest
import time_machine
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import FAQ, RSVP, Collection, Theeeme, Thing, User
from core.models.braaanding import braaanding, forget_braaanding
from core.services import storage
from core.throttles import reset_counters


@pytest.fixture(autouse=True)
def object_storage_configured(settings):
    """The suite runs as a deployment that has a bucket, because almost all of it is.

    The credentials are fake and never leave the machine: signing an upload URL is
    local arithmetic, so the ticket endpoint is exercised for real without a
    network call — the same way the Cloudinary signature endpoint used to run
    against a fake CLOUDINARY_URL.

    Without a `MEDIA_PUBLIC_BASE_URL` there is no such thing as an asset URL —
    `storage.public_url` correctly returns None rather than a relative link back
    to Django — and every serializer that exposes a photo would be testing the
    unconfigured case by accident. That case is real and has its own tests in
    `unit/test_storage.py`; it should not be the one the other 1300 run under.
    """
    settings.OBJECT_STORAGE_ENDPOINT = "https://fsn1.example-storage.com"
    settings.OBJECT_STORAGE_BUCKET = "test-bucket"
    settings.OBJECT_STORAGE_REGION = "fsn1"
    settings.OBJECT_STORAGE_ACCESS_KEY = "test-key"
    settings.OBJECT_STORAGE_SECRET_KEY = "test-secret"
    # Both URL settings, pinned rather than left to whatever base.py derived from
    # the developer's own `.env` at import time: this machine has real
    # OBJECT_STORAGE_* values in it, and a CSP assertion that reads the real
    # bucket's hostname passes here and fails in CI (or the reverse).
    settings.OBJECT_STORAGE_PUBLIC_URL = "https://test-bucket.fsn1.example-storage.com"
    settings.MEDIA_PUBLIC_BASE_URL = "https://test-bucket.fsn1.example-storage.com"
    storage._clients.clear()
    yield
    storage._clients.clear()


@pytest.fixture(autouse=True)
def google_calendar_off(settings):
    """The suite runs as a deployment with no Google OAuth client, CI's case, whatever
    the developer's own `.env` holds; the Google Calendar tests turn it on themselves."""
    settings.GOOGLE_CALENDAR_CLIENT_ID = ""
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = ""


@pytest.fixture(autouse=True)
def anonymous_api_counts_start_at_zero():
    """Every test starts with no anonymous request counted.

    `AnonymousApiThrottle` counts in process memory, which — unlike the shared
    cache's database table — no test transaction rolls back, so without this one
    test's anonymous reads would spend the next one's allowance.
    """
    reset_counters()
    yield
    reset_counters()


@pytest.fixture(autouse=True)
def the_apps_palette_is_known(db):
    """The app's palette is remembered per process (`braaanding()`) and read by every
    page and every email, so a worker has it after its first look: the steady state
    every query budget and N+1 comparison in the suite is about. A test's rollback
    fires no signal, so what one test saved would still be answered to the next;
    forgetting first and reading once puts every test at the same, known start."""
    forget_braaanding()
    braaanding()
    yield
    forget_braaanding()


@pytest.fixture(autouse=True)
def default_theeeme(db):
    """Create the default theeemes for all tests."""
    hds, _ = Theeeme.objects.get_or_create(
        code="BUU331",
        defaults={
            "name": "Bussi",
            "color_01": "bus",
            "color_02": "fog-medium-light",
            "color_03": "suomenlinna",
            "color_04": "black",
            "color_05": "black",
            "color_06": "white",
        },
    )
    Theeeme.objects.get_or_create(
        code="JMPA01",
        defaults={
            "name": "JMPA01",
            "color_01": "metro",
            "color_02": "gold",
            "color_03": "tram",
            "color_04": "black",
            "color_05": "white",
        },
    )
    return hds


@pytest.fixture
def still_clock():
    """Hold the clock still for a test that counts against a limit or a daily quota.

    The limiter counts in fixed windows and the quotas are keyed by date: a run
    that crossed the edge of one would find the count back at zero. Ask for it with
    ``usefixtures``, so it is in place before a client fixture signs its token.
    """
    with time_machine.travel(datetime(2026, 10, 26, 10, 0, tzinfo=UTC), tick=False):
        yield


@pytest.fixture
def api_client():
    """Return an API client for testing."""
    return APIClient()


@pytest.fixture
def user(db):
    """Create a test user."""
    return User.objects.create(
        code="TEST01",
        email="lala3@your-domain.test",
        name="Test User",
        # Explicit so the fixtures don't flip when the notify_news model default
        # changes (Cat. 3/news is opt-in for real new users — DESIGN §6).
        notify_news=True,
    )


@pytest.fixture
def user2(db):
    """Create a second test user."""
    return User.objects.create(
        code="TEST02",
        email="lolo2@your-domain.test",
        name="Test User 2",
        notify_news=True,
    )


@pytest.fixture
def authenticated_client(api_client, user):
    """Return an authenticated API client."""
    refresh = RefreshToken.for_user(user)
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {refresh.access_token}")
    return api_client


@pytest.fixture
def authenticated_client2(api_client, user2):
    """Return an authenticated API client for user2."""
    refresh = RefreshToken.for_user(user2)
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {refresh.access_token}")
    return api_client


@pytest.fixture
def rsvp(db, user):
    """Create a test RSVP."""
    return RSVP.objects.create(
        code="RSVP01",
        user_code=user,
        user_email=user.email,
    )


@pytest.fixture
def theeeme(default_theeeme):
    """Return the default theeeme for tests that explicitly need it."""
    return default_theeeme


@pytest.fixture
def collection(db, user):
    """Create a test collection."""
    coll = Collection.objects.create(
        code="COLL01",
        owner=user,
        headline="Test Collection",
    )
    return coll


@pytest.fixture
def public_collection(db, user):
    """A PUBLIC, ACTIVE collection — the one anyone may join by code.

    Its code is the login-to-act door on `/auth/join/`, which is also the
    simplest way for a test to give that endpoint a real target now that it
    creates nothing without one.
    """
    return Collection.objects.create(
        code="PUBCOL",
        owner=user,
        headline="Public Collection",
        visibility=Collection.Visibility.PUBLIC,
    )


@pytest.fixture
def thing(db, user, collection):
    """Create a test thing."""
    t = Thing.objects.create(
        code="THNG01",
        type="GIFT_THING",
        owner=user,
        headline="Test Thing",
    )
    collection.things.add(t)
    return t


@pytest.fixture
def faq(db, user2, thing):
    """Create a test FAQ."""
    f = FAQ.objects.create(
        code="FAQ001",
        thing=thing,
        questioner=user2,
        question="Is this available?",
    )
    return f


@pytest.fixture
def security_log(caplog):
    """Capture the ``security`` logger, which deliberately does not propagate.

    ``config/settings`` gives it its own handler and ``propagate: False``, so
    caplog's root handler never sees a single record from it — plain ``caplog``
    reads empty here no matter what the code does. That is worse than useless
    for any test that reads it: every negative assertion ("this must NOT be logged")
    would pass vacuously and certify nothing. Attach caplog's own handler to the
    logger instead, and take it off again afterwards.
    """
    logger = logging.getLogger("security")
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.WARNING, logger="security")
    yield caplog
    logger.removeHandler(caplog.handler)


class _HeldThread:
    """A ``threading.Thread`` that is kept, not started: the test runs its target."""

    made = []

    def __init__(self, target, daemon=False):
        self.target, self.daemon = target, daemon
        _HeldThread.made.append(self)

    def start(self):
        pass


@pytest.fixture
def held_threads(monkeypatch, settings):
    """Production's ``send_in_background``, with each thread held for the test to run.

    ``EMAIL_SEND_ASYNC`` is on, so the send goes to a daemon thread; the thread is kept,
    not started, and the test calls ``thread.target()`` when it wants the send to happen.
    In production that target runs on its own thread and closes that thread's database
    connection when it ends; here it runs on the test's, so ``email_service.connection``
    is a mock: closing the test's connection would break whatever reads the database
    next (on PostgreSQL; closing SQLite's in-memory one does nothing, which hid it)."""
    from unittest import mock

    from core.services import email_service

    settings.EMAIL_SEND_ASYNC = True
    _HeldThread.made = []
    monkeypatch.setattr(email_service.threading, "Thread", _HeldThread)
    monkeypatch.setattr(email_service, "connection", mock.Mock())
    return _HeldThread.made
