"""The brand typeface is asked for from the ``<head>`` when the build holds it.

Curiosa is not in the repository, so the preload cannot be fixed in ``index.html``:
a build without the file must come out byte for byte as it did, and a build with it
must name the very address the stylesheet's ``@font-face`` asks for.
"""

import re
from pathlib import Path

import pytest
from django.conf import settings
from django.test import Client, override_settings

from core.services import brand_font
from core.services.brand_font import FONT_NAME, inject_brand_font_preload

HEAD = "<!doctype html><html><head><title>OIUEEI</title></head><body></body></html>"
FONTS_CSS = Path(__file__).resolve().parents[3] / "frontend" / "src" / "fonts" / "oiueei-fonts.css"


@pytest.fixture(autouse=True)
def fresh_lookup():
    brand_font._preload_tag.cache_clear()
    yield
    brand_font._preload_tag.cache_clear()


def _build(tmp_path, with_font):
    dist = tmp_path / "frontend" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(HEAD, encoding="utf-8")
    if with_font:
        font = dist / FONT_NAME
        font.parent.mkdir(parents=True)
        font.write_bytes(b"wOF2")
    return tmp_path


def _page(tmp_path):
    with override_settings(BASE_DIR=tmp_path):
        return Client().get("/login").content.decode()


@pytest.mark.django_db
class TestWhatIsServed:
    def test_a_build_with_the_font_preloads_it_before_the_head_closes(self, tmp_path):
        body = _page(_build(tmp_path, with_font=True))

        assert (
            '<link rel="preload" href="/static/fonts/curiosa/Curiosa-Variable.woff2" '
            'as="font" type="font/woff2" crossorigin></head>'
        ) in body

    def test_a_font_preload_must_carry_crossorigin_or_the_browser_downloads_it_twice(
        self, tmp_path
    ):
        body = _page(_build(tmp_path, with_font=True))

        link = re.search(r'<link rel="preload"[^>]*>', body).group(0)
        assert " crossorigin" in link

    def test_a_build_without_the_font_serves_no_preload(self, tmp_path):
        body = _page(_build(tmp_path, with_font=False))

        assert "preload" not in body
        assert "font" not in body.lower().replace("braaanding", "")

    def test_the_preload_is_the_only_difference_a_font_makes_to_the_page(self, tmp_path):
        with_font = _page(_build(tmp_path / "a", with_font=True))
        without = _page(_build(tmp_path / "b", with_font=False))

        tag = re.search(r'<link rel="preload"[^>]*>', with_font).group(0)
        assert with_font.replace(tag, "") == without

    def test_the_address_is_the_one_the_stylesheet_asks_for(self, tmp_path):
        # The @font-face names the file relative to the site root; the build puts the
        # whole site under STATIC_URL, so the preload is that same path under it.
        declared = set(re.findall(r"url\('/([^']+\.woff2)'\)", FONTS_CSS.read_text()))
        assert declared == {FONT_NAME}

        body = _page(_build(tmp_path, with_font=True))

        href = re.search(r'<link rel="preload" href="([^"]+)"', body).group(1)
        assert href == f"/{settings.STATIC_URL.strip('/')}/{FONT_NAME}"


class TestTheLookup:
    def test_a_font_that_appears_later_is_not_looked_for_again_in_this_process(self, tmp_path):
        built = _build(tmp_path, with_font=False)
        dist = str(built / "frontend" / "dist")
        assert brand_font._preload_tag(dist) == ""

        font = built / "frontend" / "dist" / FONT_NAME
        font.parent.mkdir(parents=True)
        font.write_bytes(b"wOF2")

        assert brand_font._preload_tag(dist) == ""

    def test_the_file_is_looked_up_once_however_many_pages_are_served(self, tmp_path, monkeypatch):
        built = _build(tmp_path, with_font=True)
        calls = []
        real = Path.is_file

        def counting(self):
            calls.append(self)
            return real(self)

        monkeypatch.setattr(Path, "is_file", counting)
        with override_settings(BASE_DIR=built):
            for _ in range(3):
                inject_brand_font_preload(HEAD)

        assert len([c for c in calls if c.name == "Curiosa-Variable.woff2"]) == 1

    def test_a_hashed_storage_that_does_not_know_the_file_gives_no_preload(
        self, tmp_path, monkeypatch
    ):
        built = _build(tmp_path, with_font=True)

        def unknown(name):
            raise ValueError("Missing staticfiles manifest entry")

        monkeypatch.setattr(brand_font.staticfiles_storage, "url", unknown)
        with override_settings(BASE_DIR=built):
            assert inject_brand_font_preload(HEAD) == HEAD

    def test_a_page_without_a_head_comes_back_as_it_was(self, tmp_path):
        built = _build(tmp_path, with_font=True)
        with override_settings(BASE_DIR=built):
            assert inject_brand_font_preload("<p>no head</p>") == "<p>no head</p>"
