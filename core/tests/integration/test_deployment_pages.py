"""``DEPLOYMENT_PAGES`` — the ``<head>`` and text of a deployment's own pages.

A deployment's own pages (``/welcome``, say) live in the SPA, so the server sent them
with the site's card and an empty ``#root``. Naming a function in the setting gives
each exact path its own title, description, canonical, text and JSON-LD, in the
deployment's language, with no query; the sitemap lists them. A function that fails
costs the page its own card, never the page.
"""

import json
import logging
import re
from xml.etree import ElementTree

import pytest
from django.core.checks import Error
from django.test import Client, override_settings

from core.checks import check_deployment_pages
from core.services.link_preview import deployment_preview, json_ld_script
from core.tests import sample_deployment_pages as sample

HEAD = (
    '<!doctype html><html lang="en"><head><title>OIUEEI</title></head>'
    '<body><div id="root"></div></body></html>'
)
PAGES = "core.tests.sample_deployment_pages.pages"


@pytest.fixture
def built(tmp_path, db):
    dist = tmp_path / "frontend" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(HEAD, encoding="utf-8")
    sample.calls.clear()
    with override_settings(BASE_DIR=tmp_path):
        yield tmp_path


def _body(path):
    return Client().get(path, HTTP_HOST="testserver").content.decode()


def _root(body):
    start = body.index('<div id="root">') + len('<div id="root">')
    return body[start : body.rindex("</div>")]


class TestADeploymentsPage:
    @pytest.fixture(autouse=True)
    def _named(self, settings):
        settings.DEPLOYMENT_PAGES = PAGES
        settings.EMAIL_LANGUAGE = "es"

    @pytest.mark.parametrize("path", ["/welcome", "/welcome/"])
    def test_it_is_served_with_its_own_head_and_text(self, built, path):
        body = _body(path)

        assert body.startswith('<!doctype html><html lang="es"><head>')
        assert "<title>Bienvenida · OIUEEI</title>" in body
        assert '<meta property="og:title" content="Bienvenida · OIUEEI">' in body
        assert '<meta name="description" content="What this place is">' in body
        assert '<meta property="og:url" content="http://testserver/welcome">' in body
        assert '<link rel="canonical" href="http://testserver/welcome">' in body
        assert _root(body) == "<main><h1>Welcome</h1><p>Our own words.</p></main>"
        assert sample.calls == ["es"]

    def test_its_json_ld_is_a_data_block_that_cannot_close_early(self, built):
        body = _body("/welcome")

        script = re.search(r'<script type="application/ld\+json">(.*?)</script>', body).group(1)
        assert json.loads(script) == {"@type": "WebPage", "name": "Welcome </script><b>"}
        assert "<b>" not in body

    def test_a_path_written_with_its_slash_is_the_same_page(self, built):
        assert "<title>FAQ</title>" in _body("/faq")

    def test_only_the_exact_path_is_its_page(self, built):
        assert _body("/welcome/more") == _body("/nowhere/at-all")

    def test_it_asks_the_database_nothing(self, built, django_assert_num_queries):
        with django_assert_num_queries(0):
            Client().get("/welcome")

    def test_the_sitemap_lists_it_after_legal(self, built):
        body = Client().get("/sitemap.xml", HTTP_HOST="testserver").content.decode()

        assert re.findall(r"<loc>([^<]*)</loc>", body) == [
            "http://testserver/",
            "http://testserver/legal",
            "http://testserver/welcome",
            "http://testserver/faq",
        ]


def _alternates(body):
    return re.findall(r'<link rel="alternate" hreflang="([^"]*)" href="([^"]*)">', body)


def _named(name):
    return override_settings(DEPLOYMENT_PAGES=f"core.tests.sample_deployment_pages.{name}")


class TestAPageInSeveralLanguages:
    @pytest.fixture(autouse=True)
    def _instance(self, settings):
        settings.EMAIL_LANGUAGE = "es"

    @pytest.mark.parametrize(
        "path, lang",
        [("/welcome", "es"), ("/ca/welcome", "ca"), ("/en/welcome/", "en")],
    )
    def test_its_lang_is_the_pages_own_else_the_instances(self, built, path, lang):
        with _named("multilingual"):
            body = _body(path)

        assert body.startswith(f'<!doctype html><html lang="{lang}"><head>')

    def test_the_function_still_gets_the_instances_language(self, built):
        with _named("multilingual"):
            _body("/en/welcome")

        assert sample.calls == ["es"]

    def test_each_version_is_an_absolute_link_the_default_one_included(self, built):
        with _named("multilingual"):
            body = _body("/ca/welcome")

        assert _alternates(body) == [
            ("x-default", "http://testserver/welcome"),
            ("es", "http://testserver/es/welcome"),
            ("ca", "http://testserver/ca/welcome"),
            ("en", "http://testserver/en/welcome"),
        ]

    @pytest.mark.parametrize(
        "path, expected",
        [
            (
                "/bienvenida",
                [("ca", "http://testserver/ca/x"), ("es", "http://testserver/bienvenida")],
            ),
            (
                "/own-lang-taken",
                [
                    ("ca", "http://testserver/ca/x"),
                    ("x-default", "http://testserver/own-lang-taken"),
                ],
            ),
            (
                "/all-taken",
                [("ca", "http://testserver/ca/x"), ("x-default", "http://testserver/x")],
            ),
        ],
    )
    def test_a_page_missing_from_its_own_versions_is_added(self, built, path, expected):
        with _named("only_others"):
            assert _alternates(_body(path)) == expected

    def test_what_is_no_language_or_no_path_here_is_dropped_and_warned_about(self, built, caplog):
        with _named("bad_values"), caplog.at_level(logging.WARNING, "core.services.link_preview"):
            response = Client().get("/welcome", HTTP_HOST="testserver")

        body = response.content.decode()
        assert response.status_code == 200
        assert body.startswith('<!doctype html><html lang="es">')
        # Only the last entry is a path on this site, and it is escaped; the page
        # that it leaves out is added under its language.
        assert _alternates(body) == [
            ("x-default", "http://testserver/ok%22%3E%3Cscript%3Ex%3C/script%3E"),
            ("es", "http://testserver/welcome"),
        ]
        assert "<script>x" not in body and "evil.example" not in body
        messages = [r.getMessage() for r in caplog.records]
        assert all("DEPLOYMENT_PAGES" in m and "/welcome" in m for m in messages)
        for bad in ("'fr'", "'es'", "'ca'", "'en'", "'de'"):
            assert any(bad in m for m in messages), bad

    def test_alternates_that_are_no_dict_are_ignored(self, built, caplog):
        with _named("bad_values"), caplog.at_level(logging.WARNING, "core.services.link_preview"):
            body = _body("/list")

        assert _alternates(body) == []
        assert any("no dict" in r.getMessage() for r in caplog.records)

    def test_the_sitemap_lists_the_versions_of_each_page(self, built):
        with _named("multilingual"):
            body = Client().get("/sitemap.xml", HTTP_HOST="testserver").content.decode()

        assert 'xmlns:xhtml="http://www.w3.org/1999/xhtml"' in body
        entry = re.search(r"<url><loc>http://testserver/ca/welcome</loc>(.*?)</url>", body)
        assert re.findall(r'hreflang="([^"]*)" href="([^"]*)"/>', entry.group(1)) == [
            ("x-default", "http://testserver/welcome"),
            ("es", "http://testserver/es/welcome"),
            ("ca", "http://testserver/ca/welcome"),
            ("en", "http://testserver/en/welcome"),
        ]
        assert body.count("<xhtml:link ") == 16
        assert "<url><loc>http://testserver/legal</loc></url>" in body
        ElementTree.fromstring(body)


class TestAPageThatSaysNothingNew:
    """The bytes served before a page could name a language or versions."""

    @pytest.fixture(autouse=True)
    def _instance(self, settings):
        settings.DEPLOYMENT_PAGES = PAGES
        settings.EMAIL_LANGUAGE = "es"

    def test_the_page(self, built):
        # The app's palette is written after the card and is not the page's.
        body = re.sub(
            r'<style id="braaanding">.*?</style><meta name="braaanding-koro" content="[^"]*">',
            "",
            _body("/welcome"),
        )

        assert body == (
            '<!doctype html><html lang="es"><head><title>Bienvenida · OIUEEI</title>'
            '<meta name="description" content="What this place is">'
            '<meta property="og:description" content="What this place is">'
            '<meta property="og:title" content="Bienvenida · OIUEEI">'
            '<meta property="og:site_name" content="OIUEEI">'
            '<meta property="og:type" content="website">'
            '<meta property="og:url" content="http://testserver/welcome">'
            '<link rel="canonical" href="http://testserver/welcome">'
            '<script type="application/ld+json">{"@type":"WebPage",'
            '"name":"Welcome \\u003c/script\\u003e\\u003cb\\u003e"}</script>'
            '<meta name="twitter:card" content="summary">'
            '</head><body><div id="root"><main><h1>Welcome</h1><p>Our own words.</p></main>'
            "</div></body></html>"
        )

    def test_the_sitemap(self, built):
        body = Client().get("/sitemap.xml", HTTP_HOST="testserver").content.decode()

        assert body == (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            "<url><loc>http://testserver/</loc></url>"
            "<url><loc>http://testserver/legal</loc></url>"
            "<url><loc>http://testserver/welcome</loc></url>"
            "<url><loc>http://testserver/faq</loc></url></urlset>\n"
        )


class TestTheRoot:
    """``/`` is a page like any other: the address a visitor's own front page is at."""

    def test_a_deployment_may_give_it_its_own_card_and_text(self, built):
        with _named("with_root"):
            preview = deployment_preview("/")
            body = _body("/")
            sitemap = Client().get("/sitemap.xml", HTTP_HOST="testserver").content.decode()

        assert preview["title"] == "Front page"
        assert "<title>Front page</title>" in body
        assert '<link rel="canonical" href="http://testserver/">' in body
        assert _root(body) == "<main><h1>Front page</h1></main>"
        assert sitemap.count("<loc>http://testserver/</loc>") == 1

    def test_the_other_pages_keep_the_sites_card(self, built):
        with _named("with_root"):
            assert "Front page" not in _body("/nowhere/at-all")

    @pytest.mark.parametrize("pages", ["", PAGES])
    def test_unnamed_it_gets_the_sites_card_like_any_page(self, built, pages):
        with override_settings(DEPLOYMENT_PAGES=pages):
            assert deployment_preview("/") is None
            assert _body("/") == _body("/nowhere/at-all")


class TestAFunctionThatFails:
    @pytest.mark.parametrize("name", ["broken", "not_a_dict", "not_pages"])
    def test_the_page_gets_the_sites_card_and_a_warning(self, built, caplog, name):
        with override_settings(DEPLOYMENT_PAGES=f"core.tests.sample_deployment_pages.{name}"):
            with caplog.at_level(logging.WARNING, logger="core.services.link_preview"):
                body = _body("/welcome")
                sitemap = Client().get("/sitemap.xml").content

        # What is left is a single segment no page names: the card of an address nobody has.
        with override_settings(DEPLOYMENT_PAGES=""):
            assert body == _body("/me")
        assert b"/welcome" not in sitemap
        assert any("DEPLOYMENT_PAGES" in r.getMessage() for r in caplog.records)


class TestTheStandalone:
    def test_with_none_named_a_path_is_the_sites_card(self, built):
        with override_settings(DEPLOYMENT_PAGES=""):
            assert _body("/welcome") == _body("/me")


class TestTheCheck:
    def test_an_empty_setting_has_no_check(self):
        with override_settings(DEPLOYMENT_PAGES=""):
            assert check_deployment_pages(None) == []

    def test_a_real_function_passes(self):
        with override_settings(DEPLOYMENT_PAGES=PAGES):
            assert check_deployment_pages(None) == []

    def test_a_path_that_does_not_import_is_an_error(self):
        with override_settings(DEPLOYMENT_PAGES="deployment.pages.Typo"):
            errors = check_deployment_pages(None)

        assert [e.id for e in errors] == ["core.E007"]
        assert isinstance(errors[0], Error)
        assert "deployment.pages.Typo" in errors[0].msg

    def test_something_importable_that_is_not_callable_is_an_error(self):
        with override_settings(DEPLOYMENT_PAGES="core.tests.sample_deployment_pages.not_callable"):
            assert [e.id for e in check_deployment_pages(None)] == ["core.E007"]


class TestJsonLdScript:
    @pytest.mark.parametrize("text", ["</script>", "<!--", "a & b", "</SCRIPT >"])
    def test_no_value_can_end_the_block_and_the_data_reads_back(self, text):
        out = json_ld_script({"name": text})
        inner = out.removeprefix('<script type="application/ld+json">').removesuffix("</script>")

        assert "<" not in inner and ">" not in inner and "&" not in inner
        assert json.loads(inner) == {"name": text}
