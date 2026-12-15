"""``/c/<name>``: a collection's web address, served as the app and as a link card.

The SPA is served as it is (no redirect: the app resolves the name), the visit
spends the anonymous allowance like any page that asks the database, and the card is
the collection's own only when a stranger could already read it. A closed collection
and a name that exists nowhere must be told apart by nobody: the same bytes.
"""

import types

import pytest
from django.test import Client, override_settings

from core import throttles
from core.models import Collection, Thing, User
from core.services.collection_slugs import set_slug
from core.services.link_preview import route_for_preview

HEAD = "<!doctype html><html><head><title>OIUEEI</title></head><body></body></html>"
GROUP_TITLE = "<title>The street — OIUEEI</title>"


@pytest.fixture(autouse=True)
def built(tmp_path, db):
    dist = tmp_path / "frontend" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(HEAD, encoding="utf-8")
    with override_settings(BASE_DIR=tmp_path):
        yield tmp_path


@pytest.fixture
def owner(db):
    return User.objects.create(code="NAMOW1", email="lele31@your-domain.test", name="Owner")


def _collection(owner, code="NAM001", **fields):
    fields.setdefault("headline", "The street")
    fields.setdefault("description", "Things we share")
    fields.setdefault("visibility", Collection.Visibility.PUBLIC)
    return Collection.objects.create(code=code, owner=owner, **fields)


def _get(path, **extra):
    return Client().get(path, HTTP_HOST="testserver", **extra)


def _site_card():
    return _get("/nowhere/at-all").content.decode()


# --- the page ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "/c/casa-del-mig",
        "/c/casa-del-mig/",
        "/c/CASA-Del-Mig",
        "/c/casa-del-mig/things/AbC123",
        "/c/casa-del-mig/settings/appearance",
        "/c/casa-del-mig/join?thing=XyZ789",
        "/c/never-heard-of-it",
    ],
)
def test_the_page_is_the_app_served_as_it_is_with_no_redirect(owner, path):
    named = _collection(owner)
    set_slug(named, "casa-del-mig")
    response = _get(path)
    assert response.status_code == 200
    assert "Location" not in response
    assert "<body></body>" in response.content.decode()


def test_the_index_is_not_cached(owner):
    assert _get("/c/casa-del-mig")["Cache-Control"] == "no-cache"


def test_a_name_longer_than_the_route_allows_is_not_its_route(owner):
    # Outside the pattern it falls to the catch-all: still the app, never an error.
    assert _get("/c/" + "a" * 65).status_code == 200


# --- the card ----------------------------------------------------------------------


def test_a_public_collection_gets_its_card_under_its_name(owner):
    set_slug(_collection(owner), "casa-del-mig")
    body = _get("/c/casa-del-mig").content.decode()
    assert GROUP_TITLE in body
    assert '<meta property="og:description" content="Things we share">' in body


def test_the_card_says_the_current_name_even_when_reached_by_an_old_one(owner):
    from datetime import timedelta

    from django.utils import timezone

    collection = _collection(owner)
    start = timezone.now() - timedelta(days=100)
    set_slug(collection, "old-name", now=start)
    set_slug(collection, "new-name", now=start + timedelta(days=40))
    body = _get("/c/old-name").content.decode()
    assert '<meta property="og:url" content="http://testserver/c/new-name">' in body
    assert "old-name" not in body


def test_the_card_of_a_page_under_the_name_keeps_the_subpage_in_its_address(owner):
    set_slug(_collection(owner), "casa-del-mig")
    body = _get("/c/casa-del-mig/join").content.decode()
    assert '<meta property="og:url" content="http://testserver/c/casa-del-mig/join">' in body


def test_a_thing_under_the_name_gets_the_things_card(owner):
    collection = _collection(owner)
    set_slug(collection, "casa-del-mig")
    thing = Thing.objects.create(code="THG001", owner=owner, headline="Drill")
    collection.things.add(thing)
    body = _get("/c/casa-del-mig/things/THG001").content.decode()
    assert "<title>Drill — OIUEEI</title>" in body
    assert (
        '<meta property="og:url" content="http://testserver/c/casa-del-mig/things/THG001">' in body
    )


def test_a_thing_that_is_not_in_that_collection_gets_the_site_card(owner):
    set_slug(_collection(owner), "casa-del-mig")
    other = _collection(owner, code="NAM002")
    stray = Thing.objects.create(code="THG002", owner=owner, headline="Drill")
    other.things.add(stray)
    assert _get("/c/casa-del-mig/things/THG002").content.decode() == _site_card()


def test_a_closed_collection_and_a_name_that_exists_nowhere_get_the_very_same_page(owner):
    closed = _collection(owner, visibility=Collection.Visibility.PRIVATE)
    set_slug(closed, "private-one")
    shut = _get("/c/private-one").content
    missing = _get("/c/never-heard-of-it").content
    assert shut == missing
    assert shut.decode() == _site_card()


def test_an_inactive_collection_gets_the_site_card(owner):
    inactive = _collection(owner, status=Collection.Status.INACTIVE)
    set_slug(inactive, "casa-del-mig")
    assert _get("/c/casa-del-mig").content.decode() == _site_card()


def test_the_card_never_carries_the_name_of_a_closed_collection(owner):
    closed = _collection(owner, visibility=Collection.Visibility.PRIVATE)
    set_slug(closed, "private-one")
    assert "private-one" not in _get("/c/private-one").content.decode()


@pytest.mark.parametrize(
    "path,route",
    [
        ("/c/casa-del-mig", ("named_collection", "casa-del-mig", "")),
        ("/c/casa-del-mig/join", ("named_collection", "casa-del-mig", "/join")),
        ("/c/casa-del-mig/things/AbC123", ("named_thing", "casa-del-mig", "AbC123")),
        ("/c/casa-del-mig/settings/appearance", None),
        ("/c", None),
        ("/c/", None),
    ],
)
def test_only_the_routes_that_have_a_card_are_looked_up(path, route):
    assert route_for_preview(path) == route


# --- the allowance -----------------------------------------------------------------


@pytest.fixture
def limits_on(settings, monkeypatch):
    settings.RATELIMIT_ENABLE = True
    settings.ANON_API_RATE = "3/m"
    monkeypatch.setattr(throttles, "time", types.SimpleNamespace(time=lambda: 1_800_000_030.0))


def test_a_visit_to_a_name_spends_the_allowance_and_past_it_asks_nothing(
    owner, limits_on, django_assert_num_queries
):
    set_slug(_collection(owner), "casa-del-mig")
    for _ in range(3):
        assert GROUP_TITLE in _get("/c/casa-del-mig").content.decode()
    with django_assert_num_queries(0):
        response = _get("/c/casa-del-mig")
    assert response.status_code == 200
    assert response.content.decode() == _site_card()


def test_a_subpage_with_no_card_spends_nothing(owner, limits_on):
    set_slug(_collection(owner), "casa-del-mig")
    for _ in range(6):
        _get("/c/casa-del-mig/settings/appearance")
    assert GROUP_TITLE in _get("/c/casa-del-mig").content.decode()


def test_the_route_is_the_products_and_sits_ahead_of_the_catch_all():
    from django.urls import resolve

    from config.urls import collection_name_page

    assert resolve("/c/casa-del-mig").func is collection_name_page
    assert resolve("/c/casa-del-mig/things/AbC123").func is collection_name_page
