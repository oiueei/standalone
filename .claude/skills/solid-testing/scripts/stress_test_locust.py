"""OIUEEI load-test scenarios for Locust.

Run ONLY against a disposable staging target (see stress-testing.md) — never
production. Two user classes mirror the real traffic mix:

- AnonymousVisitor — the open web: public collections, things, /legal, /health.
- AuthenticatedMember — dashboard reads and an occasional write, using
  pre-generated Bearer tokens (OIUEEI's auth is magic-link: there is no
  password to log in with, so tokens are minted out-of-band on the staging
  target and fed here via TOKENS_FILE; each simulated member keeps one token
  for its whole session, like a real browser would).

- PoolMember — a pool's members booking one shared thing by the hour and
  cancelling, only when POOL_THING names one (an ASSET_THING booked by the
  hour, whose group the POOL_TOKENS_FILE members are in). Every booking passes
  the thing's row lock, so this is the scenario that queues.

Usage:
    TOKENS_FILE=tokens.txt PUBLIC_COLLECTION=l1l1C1 \
    locust -f stress_test_locust.py --host https://<staging>.herokuapp.com \
           -u 50 -r 5 --run-time 10m --headless --csv results
"""

import os
import random
from datetime import datetime, timedelta
from pathlib import Path

from locust import HttpUser, between, task

# A PUBLIC collection code on the staging target (seed_demo provides l1l1C1).
PUBLIC_COLLECTION = os.environ.get("PUBLIC_COLLECTION", "l1l1C1")

_tokens_path = os.environ.get("TOKENS_FILE", "tokens.txt")


def _read_tokens(path):
    return (
        [t.strip() for t in Path(path).read_text().splitlines() if t.strip()]
        if Path(path).exists()
        else []
    )


TOKENS = _read_tokens(_tokens_path)

# A pool's shared thing booked by the hour, and its members' tokens.
POOL_THING = os.environ.get("POOL_THING", "")
POOL_TOKENS = _read_tokens(os.environ.get("POOL_TOKENS_FILE", "pool_tokens.txt"))


class AnonymousVisitor(HttpUser):
    """The open-web share of traffic (viral links, curious visitors)."""

    weight = 3
    # Humans read before they click; a load test without think time measures
    # the wrong thing (connection churn, not capacity).
    wait_time = between(2, 8)

    @task(5)
    def browse_public_collection(self):
        self.client.get(
            f"/api/v1/collections/{PUBLIC_COLLECTION}/", name="/collections/{code} [anon]"
        )

    @task(2)
    def read_a_thing(self):
        with self.client.get(
            f"/api/v1/collections/{PUBLIC_COLLECTION}/",
            name="/collections/{code} [anon]",
            catch_response=True,
        ) as res:
            things = (res.json() or {}).get("things", []) if res.ok else []
            if things:
                code = random.choice(things)["code"]
                self.client.get(f"/api/v1/things/{code}/", name="/things/{code} [anon]")

    @task(1)
    def legal_and_health(self):
        self.client.get("/api/v1/health/", name="/health")


class AuthenticatedMember(HttpUser):
    """Members with a session: dashboard reads dominate, writes are rare."""

    weight = 2
    wait_time = between(3, 10)

    def on_start(self):
        if not TOKENS:
            # No tokens provided: contribute anonymous pressure instead of
            # producing a wall of misleading 401s.
            self.token = None
            return
        self.token = random.choice(TOKENS)
        self.client.headers.update({"Authorization": f"Bearer {self.token}"})

    @task(5)
    def dashboard(self):
        if not self.token:
            return
        self.client.get("/api/v1/auth/me/", name="/auth/me")
        self.client.get("/api/v1/collections/", name="/collections [own]")
        self.client.get("/api/v1/invited-collections/", name="/invited-collections")

    @task(3)
    def read_shared_collection(self):
        if not self.token:
            return
        self.client.get(
            f"/api/v1/collections/{PUBLIC_COLLECTION}/", name="/collections/{code} [member]"
        )

    @task(1)
    def my_bookings(self):
        if not self.token:
            return
        self.client.get("/api/v1/my-bookings/", name="/my-bookings")

    @task(1)
    def ask_a_question(self):
        """The write path — rate-limited in prod config; on staging either
        disable RATELIMIT_ENABLE or accept 429s as part of the measurement
        (they are the throttle doing its job, not a server failure)."""
        if not self.token:
            return
        with self.client.get(
            f"/api/v1/collections/{PUBLIC_COLLECTION}/",
            name="/collections/{code} [member]",
            catch_response=True,
        ) as res:
            things = (res.json() or {}).get("things", []) if res.ok else []
        if things:
            code = random.choice(things)["code"]
            with self.client.post(
                f"/api/v1/things/{code}/faq/",
                json={"question": f"Load test q{random.randint(1, 9999)}"},
                name="/things/{code}/faq [write]",
                catch_response=True,
            ) as res:
                if res.status_code == 429:
                    res.success()  # the rate limiter answering is expected behaviour


class PoolMember(HttpUser):
    """A pool's member: reads the shared thing's calendar, books a stretch of it
    and cancels some of their own. Free stretches are booked at once; one over
    somebody else's booking becomes a request to give it up (201 PENDING), and a
    409 (theirs already, two holders, a request already waiting) is the rules
    answering, not a failure."""

    weight = 2 if POOL_THING else 0
    wait_time = between(2, 6)

    def on_start(self):
        self.mine = []
        self.token = random.choice(POOL_TOKENS) if POOL_TOKENS else None
        if self.token:
            self.client.headers.update({"Authorization": f"Bearer {self.token}"})

    @task(3)
    def read_the_calendar(self):
        if not self.token:
            return
        self.client.get(
            f"/api/v1/things/{POOL_THING}/calendar/?for=request",
            name="/things/{code}/calendar [pool]",
        )

    @task(3)
    def book(self):
        if not self.token:
            return
        # Two hours on the half-hour grid, somewhere in the next fortnight.
        day = datetime.now().date() + timedelta(days=random.randint(1, 14))
        start = datetime.combine(day, datetime.min.time()) + timedelta(
            minutes=30 * random.randint(16, 40)
        )
        end = start + timedelta(hours=2)
        with self.client.post(
            f"/api/v1/things/{POOL_THING}/request/",
            json={
                "start": start.isoformat(timespec="minutes"),
                "end": end.isoformat(timespec="minutes"),
            },
            name="/things/{code}/request [pool book]",
            catch_response=True,
        ) as res:
            if res.status_code == 201:
                self.mine.append(res.json()["booking_code"])
            elif res.status_code == 409:
                res.success()

    @task(1)
    def cancel(self):
        if not self.token or not self.mine:
            return
        code = self.mine.pop(random.randrange(len(self.mine)))
        with self.client.post(
            f"/api/v1/bookings/{code}/cancel/",
            name="/bookings/{code}/cancel [pool]",
            catch_response=True,
        ) as res:
            if res.status_code == 400:
                res.success()  # given up meanwhile, or the waiting request lapsed
