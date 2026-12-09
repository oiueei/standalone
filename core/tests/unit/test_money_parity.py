"""An amount is written one way on the page and in an email: one table, two readers.

``frontend/src/test/moneyParity.json`` (whose texts come from ``Intl``, not by hand) is
what ``format_money`` and the browser's ``formatMoney`` both read
(``frontend/src/utils/formatMoney.test.js`` is the other): one of the shared fixtures
``CLAUDE.md`` names.
"""

import json
from pathlib import Path

import pytest

from core.utils import format_money

ROOT = Path(__file__).resolve().parents[3]
CASES = json.loads((ROOT / "frontend" / "src" / "test" / "moneyParity.json").read_text())["cases"]


@pytest.mark.parametrize(
    ("value", "lang", "text"),
    [(c["value"], c["lang"], c["text"]) for c in CASES],
    ids=[f"{c['value']}-{c['lang']}" for c in CASES],
)
def test_the_server_writes_an_amount_as_the_browser_does(value, lang, text):
    assert format_money(value, lang) == text


def test_the_table_covers_the_three_languages():
    assert {c["lang"] for c in CASES} == {"es", "ca", "en"}


def test_a_decimal_is_written_like_its_text():
    from decimal import Decimal

    assert format_money(Decimal("1.50"), "es") == format_money("1.50", "es") == "1,50 €"


def test_a_language_the_app_does_not_have_is_written_in_english():
    assert format_money("1.50", "fr") == "€1.50"
    assert format_money("1.50", None) == "€1.50"


def test_a_regional_code_is_read_by_its_language():
    assert format_money("1.50", "es-ES") == "1,50 €"


@pytest.mark.parametrize("value", [None, "", "  ", "abc", "NaN", "Infinity", True])
def test_what_is_no_amount_gives_nothing(value):
    assert format_money(value, "es") == ""


def test_a_half_cent_rounds_up_like_the_browsers():
    assert format_money("1.005", "en") == "€1.01"


def test_a_negative_amount_keeps_its_sign_on_the_left():
    assert format_money("-1.50", "en") == "-€1.50"
    assert format_money("-1.50", "es") == "-1,50 €"
