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

import pytest
from django.core.checks import Error
from django.test import Client, override_settings

from core.checks import check_deployment_pages
from core.services.link_preview import json_ld_script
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
        assert _body("/welcome/more") == _body("/login")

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


class TestAFunctionThatFails:
    @pytest.mark.parametrize("name", ["broken", "not_a_dict", "not_pages"])
    def test_the_page_gets_the_sites_card_and_a_warning(self, built, caplog, name):
        with override_settings(DEPLOYMENT_PAGES=f"core.tests.sample_deployment_pages.{name}"):
            with caplog.at_level(logging.WARNING, logger="core.services.link_preview"):
                body = _body("/welcome")
                sitemap = Client().get("/sitemap.xml").content

        with override_settings(DEPLOYMENT_PAGES=""):
            assert body == _body("/login")
        assert b"/welcome" not in sitemap
        assert any("DEPLOYMENT_PAGES" in r.getMessage() for r in caplog.records)


class TestTheStandalone:
    def test_with_none_named_a_path_is_the_sites_card(self, built):
        with override_settings(DEPLOYMENT_PAGES=""):
            assert _body("/welcome") == _body("/login")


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
