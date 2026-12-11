"""``/robots.txt`` and ``/sitemap.xml``: the product's, unless a deployment serves its own.

Both used to fall through to the SPA catch-all and come back as the app with a 200.
The robots file lets every crawler in except into the API and the admin; the sitemap
lists the front door, ``/legal`` and the groups that count as listed with their
visible things — at the very address each page names as canonical.
"""

import importlib
import re

import pytest
from django.test import Client, override_settings
from django.urls import clear_url_caches

import config.urls
from core.models import Collection, Thing, User
from core.services.collection_slugs import set_slug

HEAD = (
    '<!doctype html><html lang="en"><head><title>OIUEEI</title></head>'
    '<body><div id="root"></div></body></html>'
)


@pytest.fixture
def owner(db):
    return User.objects.create(code="SMOWN1", email="lala22@your-domain.test", name="Lala")


def _group(owner, code, *, things=("ACTIVE",), **fields):
    fields.setdefault("headline", "Street")
    fields.setdefault("status", Collection.Status.ACTIVE)
    fields.setdefault("visibility", Collection.Visibility.PUBLIC)
    fields.setdefault("search_listed", True)
    group = Collection.objects.create(code=code, owner=owner, **fields)
    for n, status in enumerate(things):
        thing = Thing.objects.create(
            code=f"TH{code[-3:]}{n}", owner=owner, headline="Thing", status=status
        )
        group.things.add(thing)
    return group


def _locs(response):
    return re.findall(r"<loc>([^<]*)</loc>", response.content.decode())


class TestRobots:
    def test_it_lets_everyone_in_but_the_api_and_the_admin_and_names_the_sitemap(self, db):
        response = Client().get("/robots.txt", HTTP_HOST="testserver")

        assert response.status_code == 200
        assert response["Content-Type"] == "text/plain; charset=utf-8"
        assert response.content.decode().splitlines() == [
            "User-agent: *",
            "Allow: /",
            "Disallow: /api/",
            "Disallow: /oiueei-admin/",
            "",
            "Sitemap: http://testserver/sitemap.xml",
        ]


class TestSitemap:
    def test_it_is_xml_and_opens_with_the_front_door_and_legal(self, db):
        response = Client().get("/sitemap.xml", HTTP_HOST="testserver")

        assert response.status_code == 200
        assert response["Content-Type"] == "application/xml; charset=utf-8"
        assert response.content.startswith(b'<?xml version="1.0" encoding="UTF-8"?>')
        assert b'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"' in response.content
        assert _locs(response) == ["http://testserver/", "http://testserver/legal"]

    def test_a_listed_group_and_its_visible_things_are_in_it(self, owner):
        _group(owner, "SMG001", things=("ACTIVE", "TAKEN", "INACTIVE"))

        locs = _locs(Client().get("/sitemap.xml", HTTP_HOST="testserver"))

        assert locs[2:] == [
            "http://testserver/stall/SMG001",
            "http://testserver/stall/SMG001/things/TH0010",
            "http://testserver/stall/SMG001/things/TH0011",
        ]

    def test_a_named_group_is_listed_at_its_name(self, owner):
        set_slug(_group(owner, "SMG002", kind=Collection.Kind.LIBRARY), "tool-library")

        locs = _locs(Client().get("/sitemap.xml", HTTP_HOST="testserver"))

        assert locs[2:] == [
            "http://testserver/c/tool-library",
            "http://testserver/c/tool-library/things/TH0020",
        ]

    @pytest.mark.parametrize(
        "fields",
        [
            {"search_listed": False},
            {"visibility": Collection.Visibility.PRIVATE},
            {"status": Collection.Status.INACTIVE},
            {"is_onboarding": True},
        ],
        ids=["not-turned-on", "private", "inactive", "demo"],
    )
    def test_a_group_that_does_not_count_as_listed_is_not_in_it(self, owner, fields):
        _group(owner, "SMG003", **fields)

        locs = _locs(Client().get("/sitemap.xml", HTTP_HOST="testserver"))

        assert locs == ["http://testserver/", "http://testserver/legal"]

    def test_every_address_is_the_one_its_page_names_as_canonical(self, owner, tmp_path):
        set_slug(_group(owner, "SMG004"), "the-street")
        dist = tmp_path / "frontend" / "dist"
        dist.mkdir(parents=True)
        (dist / "index.html").write_text(HEAD, encoding="utf-8")

        with override_settings(BASE_DIR=tmp_path):
            for loc in _locs(Client().get("/sitemap.xml", HTTP_HOST="testserver"))[2:]:
                page = Client().get(loc.removeprefix("http://testserver"), HTTP_HOST="testserver")
                assert f'<link rel="canonical" href="{loc}">' in page.content.decode(), loc

    def test_its_queries_do_not_grow_with_the_groups(self, owner, django_assert_num_queries):
        for n in range(3):
            set_slug(_group(owner, f"SMQ00{n}", things=("ACTIVE", "ACTIVE")), f"group-{n}")

        with django_assert_num_queries(3):
            response = Client().get("/sitemap.xml")

        assert len(_locs(response)) == 2 + 3 * 3


@pytest.fixture
def deployment_serves_its_own(settings):
    settings.DEPLOYMENT_URLCONFS = ["core.tests.sample_deployment_seo_urls"]
    importlib.reload(config.urls)
    clear_url_caches()
    yield
    settings.DEPLOYMENT_URLCONFS = []
    importlib.reload(config.urls)
    clear_url_caches()


class TestADeploymentsOwnFilesWin:
    def test_its_robots_and_sitemap_are_answered_instead(self, db, deployment_serves_its_own):
        assert Client().get("/robots.txt").content == b"deployment robots"
        assert Client().get("/sitemap.xml").content == b"<deployment/>"
