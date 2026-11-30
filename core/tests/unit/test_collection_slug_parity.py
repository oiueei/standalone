"""The format of a web address (``/c/<name>``), read from the table the browser reads.

``frontend/src/test/collectionSlugParity.json`` is shared with
``frontend/src/utils/collectionSlug.test.js``: the page tells people early whether a
name has the right shape, and the server is the one that decides, so a name one side
accepts and the other refuses would either block a save the server takes or let
through one it refuses.
"""

import json
from pathlib import Path

import pytest

from core.services.collection_slugs import normalize_slug, slug_format_error

ROOT = Path(__file__).resolve().parents[3]
TABLE = json.loads(
    (ROOT / "frontend" / "src" / "test" / "collectionSlugParity.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("typed", TABLE["accepted"])
def test_a_typed_name_that_the_table_accepts_passes_the_format(typed):
    assert slug_format_error(normalize_slug(typed)) is None


@pytest.mark.parametrize("typed", TABLE["rejected"])
def test_a_typed_name_that_the_table_rejects_fails_the_format(typed):
    assert slug_format_error(normalize_slug(typed)) == "format"


@pytest.mark.parametrize("typed,stored", TABLE["normalized"])
def test_a_typed_name_is_stored_stripped_and_lowercase(typed, stored):
    assert normalize_slug(typed) == stored


def test_the_table_still_covers_both_ends_of_the_length_range():
    # 32 accepted and 33 refused are in the table, written out in full, so editing
    # the limit without the table fails here and not silently.
    assert any(len(t) == 32 for t in TABLE["accepted"])
    assert any(len(t) == 33 for t in TABLE["rejected"])
