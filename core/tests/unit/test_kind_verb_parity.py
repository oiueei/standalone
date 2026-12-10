"""The verb a price makes, and the verbs each kind holds: one table, two readers.

The form decides what to show — and which verb to ask the deployment's policy about
— from a browser copy of ``KIND_THING_TYPES`` and ``derive_thing_type``. If the two
drift, the form blocks a send the server would accept or lets through one it refuses.
``frontend/src/test/kindVerbParity.json`` is what both sides read
(``frontend/src/constants/things.test.js`` is the other): one of the shared fixtures
``CLAUDE.md`` names.
"""

import json
from decimal import Decimal
from pathlib import Path

import pytest
from rest_framework import serializers

from core.models.collection import KIND_MODES, KIND_THING_TYPES, Collection, derive_thing_type
from core.serializers.collection import normalize_allowed_thing_types

ROOT = Path(__file__).resolve().parents[3]
TABLE = json.loads((ROOT / "frontend" / "src" / "test" / "kindVerbParity.json").read_text())


def test_the_kinds_are_exactly_the_servers():
    assert {kind: tuple(verbs) for kind, verbs in TABLE["kinds"].items()} == KIND_THING_TYPES


def test_the_modes_each_kind_may_be_run_in_are_exactly_the_servers():
    assert {kind: tuple(modes) for kind, modes in TABLE["modes"].items()} == KIND_MODES


@pytest.mark.parametrize("kind", list(TABLE["modes"]))
@pytest.mark.parametrize("mode", Collection.Mode.values)
def test_a_collection_is_run_only_in_a_mode_its_kind_takes(kind, mode):
    """The table is what the forms offer; the server must refuse exactly the rest."""
    if mode in TABLE["modes"][kind]:
        assert normalize_allowed_thing_types(kind, mode, []) == list(KIND_THING_TYPES[kind])
    else:
        with pytest.raises(serializers.ValidationError):
            normalize_allowed_thing_types(kind, mode, [])


@pytest.mark.parametrize("case", TABLE["cases"], ids=lambda c: f"{c['kind']}-{c['fee']}")
def test_the_price_makes_the_verb_the_table_says(case):
    fee = Decimal(case["fee"]) if case["fee"] is not None else None

    assert derive_thing_type(case["kind"], fee) == case["verb"], case["note"]


def test_the_table_covers_every_kind_with_and_without_a_price():
    for kind in KIND_THING_TYPES:
        fees = {c["fee"] is None for c in TABLE["cases"] if c["kind"] == kind}
        assert fees == {True, False}, kind
