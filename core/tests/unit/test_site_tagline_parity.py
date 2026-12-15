"""The words of the site's own link card: the same as the app's.

`footer.tagline` in the frontend's locale files is "OIUEEI · <phrase>"; the title of
the site's card (`core.services.link_preview.site_preview`) is "OIUEEI · " and
`site_tagline` from `core/services/email_texts`. The server cannot read the app's
catalogue, so the phrase is written twice; this keeps the two from drifting apart.
The links of the text the card puts in the page (`site_link_login`, `site_link_legal`)
are the app's `login.signIn` and `footer.legal`, for the same reason.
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


@pytest.mark.parametrize("lang", ["en", "es", "ca"])
def test_the_cards_links_are_named_as_the_app_names_them(lang):
    app = json.loads((LOCALES / f"{lang}.json").read_text())

    assert T("site_link_login", lang) == app["login"]["signIn"]
    assert T("site_link_legal", lang) == app["footer"]["legal"]


@pytest.mark.parametrize("lang", ["en", "es", "ca"])
def test_the_head_of_legal_and_contact_is_titled_as_the_app_titles_them(lang):
    app = json.loads((LOCALES / f"{lang}.json").read_text())

    assert T("legal_page_title", lang) == app["legal"]["pageTitle"]
    assert T("contact_page_title", lang) == app["contact"]["pageTitle"]
