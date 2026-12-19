"""0194 — Tiili's code goes from 5BC8W6 to T11171, and its collections go with it.

Run through ``MigrationExecutor`` because what matters is the whole move: the new
row carries the name and the six colours of the old one, the collections that
pointed at it point at the new code, every other palette and collection is left
alone, and going back undoes all of it.
"""

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

BEFORE = [("core", "0193_user_bio_per_language")]
AFTER = [("core", "0194_tiili_code_t11171")]
ROLES = ("color_01", "color_02", "color_03", "color_04", "color_05", "color_06")
TILIINI = ("Tiili", ("brick", "gold-medium-light", "black", "black", "white", "white"))
OTHERS = {
    "BUU331": ("Bussi", ("bus", "fog-medium-light", "suomenlinna", "black", "black", "white")),
    "3NNG31": ("Engel", ("engel", "bus-medium-light", "copper", "black", "black", "black")),
    "M377RO": ("Metro", ("metro", "silver-medium-light", "gold", "black", "black", "black")),
}

pytestmark = pytest.mark.django_db(transaction=True)


def _migrate(targets):
    MigrationExecutor(connection).migrate(targets)
    return MigrationExecutor(connection).loader.project_state(targets).apps


def _palette(apps, code):
    row = apps.get_model("core", "Theeeme").objects.filter(code=code).first()
    return None if row is None else (row.name, tuple(getattr(row, r) for r in ROLES))


@pytest.fixture
def at_before():
    """Land on 0193 with Tiili under its old code, and always come back to the latest."""
    apps = _migrate(BEFORE)
    Theeeme = apps.get_model("core", "Theeeme")
    # Transactional tests flush the seeded rows: lay the palettes down by hand.
    Theeeme.objects.all().delete()
    for code, (name, roles) in {"5BC8W6": TILIINI, **OTHERS}.items():
        Theeeme.objects.create(code=code, name=name, **dict(zip(ROLES, roles, strict=True)))
    User = apps.get_model("core", "User")
    Collection = apps.get_model("core", "Collection")
    owner = User.objects.create(code="TLOWN1", email="lala@your-domain.test")
    Collection.objects.create(code="TLCOL1", owner=owner, headline="Tiili", theeeme_id="5BC8W6")
    Collection.objects.create(code="TLCOL2", owner=owner, headline="Bussi", theeeme_id="BUU331")
    try:
        yield apps
    finally:
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())


def _collections(apps):
    Collection = apps.get_model("core", "Collection")
    return {c.code: c.theeeme_id for c in Collection.objects.all()}


def test_the_new_code_has_the_name_and_colours_and_the_old_one_is_gone(at_before):
    after = _migrate(AFTER)

    assert _palette(after, "5BC8W6") is None
    assert _palette(after, "T11171") == TILIINI


def test_the_collection_on_tiili_follows_and_the_other_stays(at_before):
    after = _migrate(AFTER)

    assert _collections(after) == {"TLCOL1": "T11171", "TLCOL2": "BUU331"}


def test_the_other_palettes_are_untouched(at_before):
    after = _migrate(AFTER)

    assert {code: _palette(after, code) for code in OTHERS} == OTHERS
    assert after.get_model("core", "Theeeme").objects.count() == 1 + len(OTHERS)


def test_going_back_restores_the_old_code_and_its_collections(at_before):
    _migrate(AFTER)

    back = _migrate(BEFORE)

    assert _palette(back, "T11171") is None
    assert _palette(back, "5BC8W6") == TILIINI
    assert _collections(back) == {"TLCOL1": "5BC8W6", "TLCOL2": "BUU331"}


def test_a_database_without_the_row_is_left_alone(at_before):
    at_before.get_model("core", "Collection").objects.filter(code="TLCOL1").update(
        theeeme_id="BUU331"
    )
    at_before.get_model("core", "Theeeme").objects.filter(code="5BC8W6").delete()

    after = _migrate(AFTER)

    assert _palette(after, "T11171") is None
    assert after.get_model("core", "Theeeme").objects.count() == len(OTHERS)
