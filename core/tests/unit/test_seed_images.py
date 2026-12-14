"""The pictures of the demo: exactly the 29 objects that exist in the fixture folder.

A key with no object behind it is a broken image in every database seeded with it, so the
ids the seed wires are pinned here as a closed list: one that is not in it fails.
"""

import pytest
from django.core.management import call_command

from core.management.commands.seed_data import common
from core.management.commands.seed_demo import DEMO_USER_CODES
from core.models import Collection, NetworkPoint, Thing
from core.services.storage import SEED_PREFIX

pytestmark = pytest.mark.django_db

# The things of these five groups, each with a picture of its own: under the thing's code,
# except where ``NEWER_PHOTOS`` says otherwise.
THINGS_WITH_PHOTOS = {
    "N3t0C1": ["N3t001", "N3t002", "N3t003", "N3t004", "N3t005", "N3t006", "N3t007"],
    "l1l1Sw": ["L3L3S1", "l1l1S1", "l1l1S2", "l0l0S1", "1u1uS1", "La1aS1", "l0l0S2"],
    "l0l0Po": ["l0l0A1", "l0l0A2"],
    "La1aOb": ["La1aO1", "La1aO2", "La1aO3", "La1aO4"],
    "1u1uRe": ["1u1uR1", "1u1uR2", "1u1uR6", "1u1uR7"],
}
# A replaced picture takes a new id: a database seeded before still reads the old object.
NEWER_PHOTOS = {
    "La1aO1": "La1aB1",
    "La1aO2": "La1aB2",
    "La1aO3": "La1aB3",
    "La1aO4": "La1aB4",
    "l0l0A1": "l0l0A3",
    "l0l0A2": "l0l0A4",
    "1u1uR1": "1u1uX1",
    "1u1uR2": "1u1uX2",
    "1u1uR6": "1u1uX6",
    "1u1uR7": "1u1uX7",
    "l0l0S1": "l0l0X1",
    "l0l0S2": "l0l0X2",
    "l1l1S2": "l1l1X2",
    "L3L3S1": "L3L3X1",
    "N3t001": "N3tX01",
    "N3t002": "N3tX02",
    "N3t003": "N3tX03",
    "N3t004": "N3tX04",
    "N3t005": "N3tX05",
    "N3t006": "N3tX06",
    "N3t007": "N3tX07",
}
THING_PHOTOS = {
    group: [NEWER_PHOTOS.get(code, code) for code in codes]
    for group, codes in THINGS_WITH_PHOTOS.items()
}
# A group's logo is its thumbnail; two of them have none, and Lili's library has a new id
# because the object under its old one is read by databases seeded before.
COLLECTION_LOGOS = {"1u1uRe": "1u1uRe", "l1l1C1": "l1l1C1-logo", "N3t0C1": "", "l0l0Po": ""}
# A pickup point's code in the seed is the id of its picture; in the database it is found by
# its group and its person.
POINT_LOGOS = {
    ("N3t0C1", "1u1ucs"): "N3tP01",
    ("N3t0C1", "L3L3oo"): "N3tP02",
    ("1u1uC1", "La1aN1"): "1u1uP1",
    ("N3t0C1", "l0l0oh"): "",
}

# Every object the seed of these groups may point at: the 29 of the list, no more.
THE_LIST = (
    {code for codes in THING_PHOTOS.values() for code in codes}
    | {"1u1uRe", "l1l1C1-logo"}
    | {"N3tP01", "N3tP02", "1u1uP1"}
)


def test_the_list_is_the_twenty_nine_objects_of_the_fixture_folder():
    assert len(THE_LIST) == 29


def test_the_structure_wires_only_ids_of_the_list():
    wired = set()
    for row in common.THINGS:
        if any(c in row.get("collections", []) for c in THINGS_WITH_PHOTOS):
            wired.add(row["thumbnail"])
    for row in common.COLLECTIONS:
        if row["code"] in COLLECTION_LOGOS and row.get("thumbnail"):
            wired.add(row["thumbnail"])
    wired |= {p["logo"] for p in common.NETWORK_POINTS if p.get("logo")}

    assert wired == THE_LIST


def test_every_thing_of_those_groups_has_its_own_picture():
    call_command("seed_demo", lang="es", verbosity=0)

    for group, codes in THINGS_WITH_PHOTOS.items():
        things = Thing.objects.filter(collections__code=group)
        assert set(things.values_list("code", flat=True)) == set(codes), group
        for thing in things:
            photo = NEWER_PHOTOS.get(thing.code, thing.code)
            assert thing.thumbnail == f"{SEED_PREFIX}{photo}", thing.code


def test_the_groups_logos_are_the_ones_of_the_list_and_two_groups_have_none():
    call_command("seed_demo", lang="es", verbosity=0)

    seeded = {c.code: c.thumbnail for c in Collection.objects.filter(code__in=COLLECTION_LOGOS)}
    assert seeded == {
        code: f"{SEED_PREFIX}{logo}" if logo else "" for code, logo in COLLECTION_LOGOS.items()
    }


def test_the_curators_page_logos_are_seeded_and_the_one_without_stays_empty():
    call_command("seed_demo", lang="es", verbosity=0)

    seeded = {
        (p.collection_id, p.user_id): p.logo
        for p in NetworkPoint.objects.filter(user_id__in=DEMO_USER_CODES)
    }
    assert seeded == {
        key: f"{SEED_PREFIX}{logo}" if logo else "" for key, logo in POINT_LOGOS.items()
    }


def test_the_van_says_how_it_is_booked():
    from core.utils import resolve_localized

    call_command("seed_demo", lang="es", verbosity=0)
    van = Thing.objects.get(code="l0l0A1").description

    assert resolve_localized(van, "es").endswith(
        "Se reserva por horas, con dos horas de antelación; la llave está en la caja de la entrada."
    )
    assert resolve_localized(van, "ca").endswith(
        "Es reserva per hores, amb dues hores d'antelació; la clau és a la caixa de l'entrada."
    )
    assert resolve_localized(van, "en").endswith(
        "Booked by the hour, two hours ahead; the key is in the box by the door."
    )


@pytest.mark.parametrize(
    "code, shown, not_shown",
    [
        ("1u1uR1", "frosted glass", "screen"),
        ("1u1uR2", "flip chart", "board"),
        ("l0l0S1", "green glass", "clear"),
        ("l0l0S2", "vinyl records", "CDs"),
    ],
)
def test_the_words_say_what_the_picture_shows(code, shown, not_shown):
    from core.utils import resolve_localized

    call_command("seed_demo", lang="es", verbosity=0)
    words = resolve_localized(Thing.objects.get(code=code).description, "en")

    assert shown in words
    assert not_shown not in words
