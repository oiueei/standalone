"""A public group is in search engines only when its team turns it on.

A group made PUBLIC is open to its people, not necessarily to Google. Its pages say
``noindex`` until its team switches ``search_listed`` on in General, and even then
only while it is public, active and not a demo; a listed page names its own address
as canonical. A share link is an invitation and never listed. A group is born without
search engines, whatever the create body says. A private, inactive or unknown target
is still answered with the site's card, the same bytes as any page.
"""

import pytest
from django.test import Client, override_settings
from rest_framework import status
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, Thing, User
from core.services.collection_slugs import set_slug
from core.services.export_service import _collection_columns

HEAD = (
    '<!doctype html><html lang="en"><head><title>OIUEEI</title></head>'
    '<body><div id="root"></div></body></html>'
)
NOINDEX = '<meta name="robots" content="noindex">'
TOKEN = "tok_listed_group_01234"
URL = "/api/v1/collections/{}/"


@pytest.fixture
def built(tmp_path, db):
    dist = tmp_path / "frontend" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(HEAD, encoding="utf-8")
    with override_settings(BASE_DIR=tmp_path):
        yield tmp_path


@pytest.fixture
def owner(db):
    return User.objects.create(code="SLOWN1", email="lili21@your-domain.test", name="Lili")


def _group(owner, **fields):
    fields.setdefault("headline", "The street")
    fields.setdefault("status", Collection.Status.ACTIVE)
    fields.setdefault("visibility", Collection.Visibility.PUBLIC)
    group = Collection.objects.create(code="LST001", owner=owner, **fields)
    thing = Thing.objects.create(code="LTH001", owner=owner, headline="Drill")
    group.things.add(thing)
    return group


def _body(path):
    return Client().get(path, HTTP_HOST="testserver").content.decode()


def _canonical(href):
    return f'<link rel="canonical" href="http://testserver{href}">'


GROUP_PAGES = ["/stall/LST001", "/stall/LST001/join", "/things/LTH001"]
NAMED_PAGES = ["/c/the-street", "/c/the-street/join", "/c/the-street/things/LTH001"]


class TestWhatAPageTellsSearchEngines:
    @pytest.mark.parametrize("path", GROUP_PAGES + ["/stall/LST001/things/LTH001"])
    def test_a_public_group_not_turned_on_says_noindex(self, built, owner, path):
        _group(owner)

        body = _body(path)

        assert NOINDEX in body
        assert 'rel="canonical"' not in body

    @pytest.mark.parametrize(
        "path,own",
        [
            ("/stall/LST001", "/stall/LST001"),
            ("/stall/LST001/join", "/stall/LST001/join"),
            ("/things/LTH001", "/stall/LST001/things/LTH001"),
            ("/stall/LST001/things/LTH001", "/stall/LST001/things/LTH001"),
        ],
    )
    def test_a_listed_group_names_its_own_address(self, built, owner, path, own):
        _group(owner, search_listed=True)

        body = _body(path)

        assert NOINDEX not in body
        assert _canonical(own) in body

    @pytest.mark.parametrize("path", GROUP_PAGES + NAMED_PAGES)
    def test_a_listed_group_with_a_name_is_canonical_at_its_name(self, built, owner, path):
        set_slug(_group(owner, search_listed=True), "the-street")

        body = _body(path)

        own = {
            "/stall/LST001": "/c/the-street",
            "/stall/LST001/join": "/c/the-street/join",
            "/things/LTH001": "/c/the-street/things/LTH001",
        }.get(path, path)
        assert NOINDEX not in body
        assert _canonical(own) in body

    @pytest.mark.parametrize("path", NAMED_PAGES)
    def test_a_named_group_not_turned_on_says_noindex(self, built, owner, path):
        set_slug(_group(owner), "the-street")

        assert NOINDEX in _body(path)

    @pytest.mark.parametrize("path", GROUP_PAGES + NAMED_PAGES)
    def test_a_demo_group_is_never_listed_even_turned_on(self, built, owner, path):
        set_slug(_group(owner, search_listed=True, is_onboarding=True), "the-street")

        body = _body(path)

        assert NOINDEX in body
        assert 'rel="canonical"' not in body

    @pytest.mark.parametrize(
        "fields",
        [
            {"visibility": Collection.Visibility.PRIVATE},
            {"status": Collection.Status.INACTIVE},
        ],
        ids=["private", "inactive"],
    )
    @pytest.mark.parametrize("path", GROUP_PAGES)
    def test_a_private_or_inactive_group_turned_on_is_the_sites_card(
        self, built, owner, fields, path
    ):
        """Its pages say nothing of the group, so they are the site's card — whose
        canonical is the root — byte for byte a page that names nothing."""
        _group(owner, search_listed=True, **fields)

        body = _body(path)

        assert body == _body("/stall/NOPE00") == _body("/nowhere/at-all")
        assert _canonical("/") in body
        assert NOINDEX not in body

    def test_a_share_link_says_noindex_even_for_a_listed_group(self, built, owner):
        _group(owner, search_listed=True, share_token=TOKEN)

        body = _body(f"/share/{TOKEN}")

        assert NOINDEX in body
        assert 'rel="canonical"' not in body

    @pytest.mark.parametrize("path", ["/", "/nowhere/at-all"])
    def test_the_sites_card_names_the_root_as_canonical(self, built, db, path):
        body = _body(path)

        assert _canonical("/") in body
        assert NOINDEX not in body


class TestTheSwitchIsTheTeams:
    def _as(self, api_client, who):
        token = RefreshToken.for_user(who).access_token
        api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        return api_client

    def test_a_group_is_born_without_it_whatever_the_create_body_says(self, api_client, owner):
        res = self._as(api_client, owner).post(
            "/api/v1/collections/",
            {"headline": "New", "kind": "STALL", "search_listed": True},
            format="json",
        )

        assert res.status_code == status.HTTP_201_CREATED, res.data
        assert Collection.objects.get(code=res.data["code"]).search_listed is False
        assert res.data["search_listed"] is False

    def test_a_curator_turns_it_on_and_reads_it_back(self, api_client, owner):
        group = _group(owner)

        res = self._as(api_client, owner).patch(
            URL.format(group.code), {"search_listed": True}, format="json"
        )

        assert res.status_code == status.HTTP_200_OK, res.data
        group.refresh_from_db()
        assert group.search_listed is True
        assert api_client.get(URL.format(group.code)).data["search_listed"] is True

    def test_a_co_curator_may_switch_it(self, api_client, owner):
        group = _group(owner)
        helper = User.objects.create(code="SLCO01", email="lulu21@your-domain.test")
        group.invites.add(helper)
        group.co_owners.add(helper)

        res = self._as(api_client, helper).patch(
            URL.format(group.code), {"search_listed": True}, format="json"
        )

        assert res.status_code == status.HTTP_200_OK, res.data
        group.refresh_from_db()
        assert group.search_listed is True

    def test_a_member_may_neither_switch_it_nor_read_it(self, api_client, owner):
        group = _group(owner, search_listed=True)
        member = User.objects.create(code="SLMB01", email="lolo21@your-domain.test")
        group.invites.add(member)
        client = self._as(api_client, member)

        res = client.patch(URL.format(group.code), {"search_listed": False}, format="json")

        assert res.status_code == status.HTTP_403_FORBIDDEN
        group.refresh_from_db()
        assert group.search_listed is True
        assert client.get(URL.format(group.code)).data["search_listed"] is None

    def test_a_reader_with_no_session_does_not_read_it(self, api_client, owner):
        group = _group(owner, search_listed=True)

        assert api_client.get(URL.format(group.code)).data["search_listed"] is None

    def test_in_a_network_a_co_curator_may_not_switch_it(self, api_client, owner):
        group = _group(
            owner,
            kind=Collection.Kind.LIBRARY,
            mode=Collection.Mode.NETWORK,
            allowed_thing_types=["LEND_THING"],
        )
        helper = User.objects.create(code="SLCO02", email="lele21@your-domain.test")
        group.invites.add(helper)
        group.co_owners.add(helper)

        res = self._as(api_client, helper).patch(
            URL.format(group.code), {"search_listed": True}, format="json"
        )

        assert res.status_code == status.HTTP_403_FORBIDDEN
        group.refresh_from_db()
        assert group.search_listed is False

    def test_the_groups_export_carries_it(self, owner):
        assert _collection_columns(_group(owner, search_listed=True))["search_listed"] is True


class TestWhatCountsAsListed:
    @pytest.mark.parametrize(
        "fields,listed",
        [
            ({"search_listed": True}, True),
            ({"search_listed": False}, False),
            ({"search_listed": True, "visibility": Collection.Visibility.PRIVATE}, False),
            ({"search_listed": True, "status": Collection.Status.INACTIVE}, False),
            ({"search_listed": True, "is_onboarding": True}, False),
        ],
        ids=["on", "off", "private", "inactive", "demo"],
    )
    def test_on_public_active_and_not_a_demo(self, owner, fields, listed):
        assert _group(owner, **fields).is_search_listed() is listed
