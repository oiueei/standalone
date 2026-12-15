"""What a search engine that runs no JavaScript is told by each kind of page.

The pages that only mean something with a session (the doors, the
account, a group's settings) say ``noindex`` and name no canonical, so nobody takes
them for the front door; ``/legal`` and ``/contact`` have a head of their own; and a
deployment's page may name a card image and another address as its canonical.
"""

import pytest
from django.test import Client, override_settings

from core.models import Collection, User
from core.services.email_texts import T
from core.services.link_preview import is_account_route
from core.tests import sample_deployment_pages as sample

HEAD = (
    '<!doctype html><html lang="en"><head><title>OIUEEI</title></head>'
    '<body><div id="root"></div></body></html>'
)
NOINDEX = '<meta name="robots" content="noindex">'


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


ACCOUNT_PAGES = [
    "/login",
    "/logout",
    "/verify/abc123",
    "/rsvp/abc123",
    "/magic-link/abc123",
    "/me",
    "/me/edit",
    "/me/data",
    "/me/delete",
    "/me/notifications/tok",
    "/digest/mute/tok",
    "/my-bookings",
    "/owner-bookings",
    "/swaps/SWP001",
    "/new",
    "/collections/new",
    "/stall/new",
    "/library/new",
    "/shed/new",
    "/studio/new",
    "/pool/new",
    "/swap/new",
    "/stall",
    "/ABC123",
    "/library/ABC123/edit",
    "/shed/ABC123/settings/appearance",
    "/pool/ABC123/google-calendar",
    "/pool/ABC123/stats",
    "/stall/ABC123/delete",
    "/library/ABC123/invites",
    "/library/ABC123/invites/import",
    "/library/ABC123/leave",
    "/library/ABC123/add",
    "/library/ABC123/import",
    "/library/ABC123/organisation",
    "/library/ABC123/point",
    "/library/ABC123/things/THG001/edit",
    "/library/ABC123/things/THG001/request",
    "/library/ABC123/things/THG001/delete",
    "/things/THG001/edit",
    "/things/THG001/request",
    "/things/THG001/delete",
    "/c/my-street/edit",
    "/c/my-street/things/THG001/request",
]
INDEXABLE_OR_PREVIEWED = [
    "/",
    "/legal",
    "/contact",
    "/library/ABC123",
    "/library/ABC123/join",
    "/library/ABC123/things/THG001",
    "/library/ABC123/donate",
    "/library/ABC123/organisation/USR001",
    "/things/THG001",
    "/share/token",
    "/c/new",
    "/c/my-street",
    "/c/my-street/join",
]


class TestTheDoorsAndTheAccountAreNotIndexed:
    @pytest.mark.parametrize("path", [p for p in ACCOUNT_PAGES if p != "/collections/new"])
    def test_each_says_noindex_and_names_no_canonical(self, built, path):
        body = _body(path)

        assert NOINDEX in body
        assert 'rel="canonical"' not in body

    @pytest.mark.parametrize("path", ACCOUNT_PAGES)
    def test_each_is_a_page_of_the_account_by_its_shape(self, path):
        assert is_account_route(path) is True

    @pytest.mark.parametrize("path", INDEXABLE_OR_PREVIEWED)
    def test_the_pages_that_may_be_read_are_not(self, path):
        assert is_account_route(path) is False

    def test_the_front_door_keeps_its_canonical_and_stays_indexable(self, built):
        body = _body("/")

        assert NOINDEX not in body
        assert '<link rel="canonical" href="http://testserver/">' in body

    def test_it_is_the_sites_own_text_and_nothing_of_the_page(self, built):
        body = _body("/me/edit")

        assert f"<title>OIUEEI · {T('site_tagline', 'en')}</title>" in body
        assert '<meta property="og:url" content="http://testserver/">' in body
        assert "application/ld+json" not in body

    def test_a_code_that_names_a_group_and_one_that_names_nothing_get_the_same_bytes(self, built):
        owner = User.objects.create(code="SEOOW1", email="o@your-domain.test", name="O")
        Collection.objects.create(
            code="PRV001",
            owner=owner,
            headline="Secret",
            kind=Collection.Kind.LIBRARY,
            visibility=Collection.Visibility.PRIVATE,
            status=Collection.Status.ACTIVE,
        )

        assert _body("/library/PRV001/edit") == _body("/library/NOGRP1/edit")

    def test_it_asks_the_database_nothing(self, built, django_assert_num_queries):
        with django_assert_num_queries(0):
            Client().get("/me/edit")
            Client().get("/things/THG001/request")
            Client().get("/verify/abc123")

    def test_a_deployments_own_single_segment_page_is_not_taken_for_a_profile(self, built):
        with override_settings(DEPLOYMENT_PAGES="core.tests.sample_deployment_pages.pages"):
            body = _body("/welcome")

        assert NOINDEX not in body
        assert '<link rel="canonical" href="http://testserver/welcome">' in body
