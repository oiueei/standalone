"""The phrase of the site's own link card: the same words as the app's footer.

`footer.tagline` in the frontend's locale files is "OIUEEI · <phrase>"; the title of
the site's card (`core.services.link_preview.site_preview`) is "OIUEEI · " and
`site_tagline` from `core/services/email_texts`. The server cannot read the app's
catalogue, so the phrase is written twice; this keeps the two from drifting apart.
"""

import json
from pathlib import Path

import pytest

from core.services.email_texts import T

LOCALES = Path(__file__).resolve().parents[3] / "frontend" / "src" / "i18n" / "locales"


@pytest.mark.parametrize("lang", ["en", "es", "ca"])
def test_the_sites_card_says_what_the_footer_says(lang):
    footer = json.loads((LOCALES / f"{lang}.json").read_text())["footer"]["tagline"]

    assert f"OIUEEI · {T('site_tagline', lang)}" == footer
