"""0185 — ten of the curated palettes take the design's colours, and 5BC8W6 becomes Tiili.

The expected values are written out here from the design's tables, role by role, not
read from the migration: a typo in either one turns this red. Engel and Spåra are not
touched. Backwards, every row gets its previous colours and 5BC8W6 its name «M&V».
The names are part of each row's expectation, so only Tiili's may change.
"""

import importlib

import pytest
from django.apps import apps as django_apps
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from core.models import Theeeme

ROLES = ("color_01", "color_02", "color_03", "color_04", "color_05", "color_06")

# code: (name, the six roles in order)
AFTER = {
    "5BC8W6": ("Tiili", ("brick", "gold-medium-light", "black", "black", "white", "white")),
    "M377RO": ("Metro", ("metro", "silver-medium-light", "gold", "black", "black", "black")),
    "K3SS44": ("Kesä", ("summer", "metro-medium-light", "tram", "black", "white", "black")),
    "S0M0UU": ("Sumu", ("fog", "summer-medium-light", "metro", "black", "black", "black")),
    "BUU331": ("Bussi", ("bus", "fog-medium-light", "suomenlinna", "black", "black", "white")),
    "SU0M3N": (
        "Suomenlinna",
        ("suomenlinna", "copper-medium-light", "coat-of-arms", "black", "white", "black"),
    ),
    "H00774": ("Hopea", ("silver", "suomenlinna-medium-light", "bus", "black", "white", "black")),
    "K0P4R1": ("Kupari", ("copper", "brick-medium-light", "engel", "black", "black", "black")),
    "KU11T4": ("Kulta", ("gold", "coat-of-arms-medium-light", "metro", "black", "black", "black")),
    "V44K0N": (
        "Vaakuna",
        ("coat-of-arms", "tram-medium-light", "silver", "black", "black", "white"),
    ),
}

BEFORE = {
    "5BC8W6": ("M&V", ("summer", "black-5", "black", "black", "white", "black")),
    "M377RO": ("Metro", ("metro", "suomenlinna-medium-light", "gold", "black", "black", "black")),
    "K3SS44": ("Kesä", ("summer", "engel-medium-light", "tram", "black", "white", "black")),
    "S0M0UU": ("Sumu", ("fog", "engel-medium-light", "metro", "black", "black", "black")),
    "BUU331": ("Bussi", ("bus", "suomenlinna-medium-light", "copper", "black", "black", "white")),
    "SU0M3N": (
        "Suomenlinna",
        ("suomenlinna", "bus-medium-light", "bus", "black", "white", "black"),
    ),
    "H00774": ("Hopea", ("gold", "bus-medium-light", "silver", "black", "black", "black")),
    "K0P4R1": ("Kupari", ("copper", "fog-medium-light", "suomenlinna", "black", "black", "black")),
    "KU11T4": ("Kulta", ("gold", "fog-medium-light", "metro", "black", "black", "black")),
    "V44K0N": ("Vaakuna", ("summer", "fog-medium-light", "suomenlinna", "black", "black", "black")),
}

UNTOUCHED = {
    "3NNG31": ("Engel", ("engel", "bus-medium-light", "copper", "black", "black", "black")),
    "SP4740": ("Spåra", ("tram", "engel-medium-light", "summer", "black", "black", "white")),
}


def _rows(model, codes):
    return {
        row.code: (row.name, tuple(getattr(row, r) for r in ROLES))
        for row in model.objects.filter(code__in=codes)
    }


# 0194 later moved Tiili from 5BC8W6 to T11171: against the live database it is
# read under the new code, while the historical states below keep the old one.
LIVE_TIILI = "T11171"


@pytest.mark.django_db
class TestAfterTheMigrations:
    def test_each_changed_palette_has_exactly_its_six_colours_and_tiili_its_name(self):
        live = _rows(Theeeme, [LIVE_TIILI, *(c for c in AFTER if c != "5BC8W6")])
        assert {("5BC8W6" if c == LIVE_TIILI else c): v for c, v in live.items()} == AFTER

    def test_engel_and_spara_stay_as_they_were(self):
        assert _rows(Theeeme, UNTOUCHED) == UNTOUCHED

    def test_a_missing_row_is_skipped_and_not_created(self):
        migration = importlib.import_module("core.migrations.0185_theeemes_to_figma_palette")
        Theeeme.objects.filter(code="V44K0N").delete()

        migration.to_figma(django_apps, None)

        assert not Theeeme.objects.filter(code="V44K0N").exists()

    def test_tiili_whatever_its_name_was(self):
        migration = importlib.import_module("core.migrations.0185_theeemes_to_figma_palette")
        Theeeme.objects.filter(code=LIVE_TIILI).update(name="M&amp;V", code="5BC8W6")

        migration.to_figma(django_apps, None)

        assert Theeeme.objects.get(code="5BC8W6").name == "Tiili"


@pytest.mark.django_db(transaction=True)
def test_going_back_restores_the_previous_colours_and_the_name_m_and_v():
    # Transactional tests run last and earlier ones flush the seeded rows: lay the
    # palettes down as 0185 leaves them before going back.
    for code, (name, roles) in {**AFTER, **UNTOUCHED}.items():
        Theeeme.objects.update_or_create(
            code=code, defaults={"name": name, **dict(zip(ROLES, roles, strict=True))}
        )
    executor = MigrationExecutor(connection)
    try:
        executor.migrate([("core", "0184_google_calendar")])
        state_apps = (
            MigrationExecutor(connection)
            .loader.project_state([("core", "0184_google_calendar")])
            .apps
        )
        model = state_apps.get_model("core", "Theeeme")
        assert _rows(model, BEFORE) == BEFORE
        assert _rows(model, UNTOUCHED) == UNTOUCHED
    finally:
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
