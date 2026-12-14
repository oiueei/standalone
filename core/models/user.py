"""
User model for OIUEEI.
"""

from datetime import date

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.db import models

from core.models.language import Language

# Migration 0074 names this default by its old path; it is kept only so that
# migration still imports. The palette left the user for the collection.
from core.models.theeeme import random_theeeme as _random_theeeme  # noqa: F401
from core.utils import generate_id


class UserManager(BaseUserManager):
    """Custom manager for User model."""

    def create_user(self, email, password=None, **extra_fields):
        """Create and return a regular user."""
        if not email:
            raise ValueError("Email is required")
        email = self.normalize_email(email)
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, **extra_fields):
        """Create and return a superuser."""
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self.create_user(email, **extra_fields)


class User(AbstractBaseUser):
    """
    Custom User model with 6-character alphanumeric ID.
    Uses magic link authentication (no password).
    """

    class AgeRange(models.TextChoices):
        # Birth-year generations (2026-07 switch from age brackets — a birth
        # year never goes stale, an age bracket did).
        PRE_1946 = "PRE_1946", "1945 or earlier"
        BOOMER = "BOOMER", "Boomers (1946-1964)"
        GEN_X = "GEN_X", "Generation X (1965-1980)"
        GEN_Y = "GEN_Y", "Millennials (1981-1996)"
        GEN_Z = "GEN_Z", "Generation Z (1997-2012)"
        GEN_A = "GEN_A", "Generation Alpha (2013-2024)"
        GEN_B = "GEN_B", "Generation Beta (2025-2039)"

    code = models.CharField(max_length=6, primary_key=True, default=generate_id)
    email = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=32, blank=True, default="")
    created = models.DateField(default=date.today)
    last_activity = models.DateField(null=True, blank=True, default=None)
    # The day we last told this person their account had gone quiet, so the
    # grace period has somewhere to be counted from. Cleared the moment they
    # come back (see `update_last_activity`): a warning that was answered must
    # stop counting, or returning would not save them — which is the one thing
    # the email promises.
    inactivity_notified = models.DateField(null=True, blank=True, default=None)
    # Both may carry one text per language as inline JSON (see
    # core.utils.parse_localized). The visible limits, 64 and 2000 per language,
    # are the serializer's: the headline column holds three languages and `about`
    # has no width.
    headline = models.CharField(max_length=256, blank=True, default="")
    about = models.TextField(blank=True, default="")
    photo = models.CharField(max_length=255, blank=True, default="")

    # Notification preferences (see core/services/email_service.py categories).
    # Activity (Cat. 2) defaults ON — transactional, expected.
    #
    # News (Cat. 3 — the per-collection digest) also defaults ON, which is only
    # defensible because of the second, narrower control beside it:
    # `Collection.digest_muted` lets a member silence one group without giving up
    # the booking and question emails they want. DESIGN §6 forbids making the
    # exit harder than the entrance, not sensible defaults — and the exit here is
    # one link in the footer of the very email being complained about.
    #
    # It used to default OFF, which is why the digest
    # reached almost nobody: the owner had to find a buried per-collection
    # setting AND every reader had to have opted in to a switch labelled
    # "optional".
    notify_activity = models.BooleanField(default=True)
    notify_news = models.BooleanField(default=True)

    # Optional demographics. Per member they're shared only with the owner of a
    # COMMUNITY collection (on the guests page); in aggregate they appear in any
    # collection owner's stats CSV. Never public. Both default empty.
    age_range = models.CharField(max_length=8, choices=AgeRange.choices, blank=True, default="")
    postal_code = models.CharField(max_length=10, blank=True, default="")
    # The language this user's own email is written in. Blank = inherit (the
    # collection's language, else the deployment default). Strongest link in the
    # hierarchy — see email_service.resolve_email_language.
    language = models.CharField(max_length=2, choices=Language.choices, blank=True, default="")

    # Required for Django auth
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    is_superuser = models.BooleanField(default=False)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    class Meta:
        app_label = "core"
        db_table = "users"

    def __str__(self):
        return f"{self.code} ({self.email})"

    @property
    def display_name(self):
        """Human-facing name: the chosen name, falling back to the email.

        **The fallback makes this unsafe to show to anyone but the person
        themselves or somebody who already holds their address** — and the
        fallback is the common case, not the rare one: ``name`` is empty for
        every account made by ``get_or_create(email=email)``, which is everyone
        who arrived by magic link or invitation and never filled in a profile.

        Who already holds it: a collection owner sees their members' emails
        (``owner_member_rows``), and a thing owner sees a requester's
        (``BookingPeriodSerializer.requester_email``). Those readers may have
        this. Everyone else — a co-member, an invitee, a stranger being invited —
        gets the bare ``name`` and a neutral stand-in where the copy needs a
        subject (``email_service._member_name``, ``common.aMember`` in the SPA).
        Serializers read by co-members already do this one by one; see the notes
        on ``MyBookingSerializer.get_owner_name`` and its neighbours.
        """
        return self.name or self.email

    def has_perm(self, perm, obj=None):
        return self.is_superuser

    def has_module_perms(self, app_label):
        return self.is_superuser

    def update_last_activity(self):
        """Update the user's last activity date.

        Coming back also cancels any standing inactivity warning. That is the
        whole promise of the email — "signing in once is enough to keep it" — so
        a grace period that kept running would delete somebody for doing exactly
        what they were asked.

        **Writes nothing when there is nothing to write.** The column holds a
        *date*, so the second call of the day records the same value the first
        one did — and `MeView` calls this on every `GET /auth/me/`, which the SPA
        hits three or four times per page load (the CSRF-cookie fetch in
        `App.jsx`, `RequireAuth`'s probe, `useCapabilities`, and the page
        itself). That was one `UPDATE` per call on a table every request already
        reads. `DailyActivityMiddleware` keeps a cache key to avoid exactly this
        for its own row; the guard below is the same idea for a fraction of the
        cost, since the value it compares is already in memory.

        The cancelled warning still forces the write: `inactivity_notified` is
        what the deletion grace period counts from, so clearing it is never
        optional.
        """
        today = date.today()
        fields = []
        if self.last_activity != today:
            self.last_activity = today
            fields.append("last_activity")
        if self.inactivity_notified is not None:
            self.inactivity_notified = None
            fields.append("inactivity_notified")
        if fields:
            self.save(update_fields=fields)
