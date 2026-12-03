"""Seal the contact phone of a reservation in place.

The helpers below are **frozen on purpose**: a copy of what
`core.services.contact_seal` did when this migration was written (the key derived with
HKDF-SHA256 over `SECRET_KEY`, no salt, `info=b"oiueei-reservation-phone"`; a phone in
plain text recognised by the same pattern). A migration does not import live code: if
that module changes or loses a function, a new database must still migrate.
"""

import base64
import re

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.db import migrations, models

_PHONE_INFO = b"oiueei-reservation-phone"
_PHONE_PATTERN = re.compile(r"^[0-9 +().-]{6,32}$")
_PHONE_MIN_DIGITS = 6


def _fernet():
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=_PHONE_INFO).derive(
        settings.SECRET_KEY.encode()
    )
    return Fernet(base64.urlsafe_b64encode(key))


def _seal(text):
    text = (text or "").strip()
    if not text:
        return ""
    return _fernet().encrypt(text.encode()).decode()


def _is_sealed(value):
    if not value:
        return False
    try:
        _fernet().decrypt(str(value).encode())
    except (InvalidToken, ValueError, TypeError):
        return False
    return True


def _looks_like_phone(value):
    value = str(value or "")
    digits = sum(ch.isdigit() for ch in value)
    return bool(_PHONE_PATTERN.match(value)) and digits >= _PHONE_MIN_DIGITS


def _unseal(value):
    """The phone a token holds, a phone in plain text as it is, else ``""``."""
    if not value:
        return ""
    try:
        return _fernet().decrypt(str(value).encode()).decode()
    except (InvalidToken, ValueError, TypeError):
        return str(value) if _looks_like_phone(value) else ""


def seal_phones(apps, schema_editor):
    """Seals every phone still kept as readable text. Idempotent: a token is left alone."""
    BookingPeriod = apps.get_model("core", "BookingPeriod")
    for pk, value in list(
        BookingPeriod.objects.exclude(contact_phone="").values_list("pk", "contact_phone")
    ):
        if not _is_sealed(value):
            BookingPeriod.objects.filter(pk=pk).update(contact_phone=_seal(value))


def unseal_phones(apps, schema_editor):
    """Back to readable text, so the previous release (which shows the column as is, in a
    column of 32) finds no token. One that cannot be opened is emptied: it would not fit."""
    BookingPeriod = apps.get_model("core", "BookingPeriod")
    for pk, value in list(
        BookingPeriod.objects.exclude(contact_phone="").values_list("pk", "contact_phone")
    ):
        if _is_sealed(value) or len(value) > 32:
            BookingPeriod.objects.filter(pk=pk).update(contact_phone=_unseal(value))


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0179_lending_contact"),
    ]

    operations = [
        migrations.AlterField(
            model_name="bookingperiod",
            name="contact_phone",
            field=models.TextField(blank=True, db_default="", default=""),
        ),
        migrations.RunPython(seal_phones, unseal_phones),
    ]
