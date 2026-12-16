"""The web address of a collection through the API: writing it, asking whether a
name is free, and resolving one.

The rules themselves are in ``test_collection_slugs.py``; here the point is who may
ask what, the shape of each answer, and that a closed collection shows nothing but
the fact that a name exists.
"""

from datetime import UTC, datetime, timedelta

import pytest
import time_machine
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.models import Collection, CollectionSlug
from core.services.collection_slugs import set_slug
from core.tests.factories import CollectionFactory, UserFactory

pytestmark = pytest.mark.django_db

# The limits count in fixed windows: a run that crossed the edge of one would find
# the counter back at zero, so the tests that count stand still in time.
FROZEN = datetime(2026, 10, 26, 10, 0, tzinfo=UTC)


def _client_for(api_client, user):
    from rest_framework_simplejwt.tokens import RefreshToken

    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return api_client


@pytest.fixture
def client_of():
    from rest_framework.test import APIClient

    return lambda user: _client_for(APIClient(), user)


def _patch(client, collection, **body):
    return client.patch(f"/api/v1/collections/{collection.code}/", body, format="json")


# --- writing it ------------------------------------------------------------------


def test_the_owner_names_the_collection_and_reads_the_name_back(client_of):
    collection = CollectionFactory()
    client = client_of(collection.owner)
    response = _patch(client, collection, slug="  Casa-Del-Mig ")
    assert response.status_code == 200
    assert collection.current_slug() == "casa-del-mig"
    detail = client.get(f"/api/v1/collections/{collection.code}/")
    assert detail.data["slug"] == "casa-del-mig"


def test_a_co_curator_may_name_it_too(client_of):
    collection = CollectionFactory(mode=Collection.Mode.PROPRIETARY)
    helper = UserFactory()
    collection.invites.add(helper)
    collection.co_owners.add(helper)
    client = client_of(helper)
    assert _patch(client, collection, slug="casa-del-mig").status_code == 200
    assert collection.current_slug() == "casa-del-mig"
    assert client.get(f"/api/v1/collections/{collection.code}/").data["slug"] == "casa-del-mig"


def test_a_plain_member_and_a_stranger_cannot_name_it(client_of):
    collection = CollectionFactory()
    member, stranger = UserFactory(), UserFactory()
    collection.invites.add(member)
    for user in (member, stranger):
        response = _patch(client_of(user), collection, slug="casa-del-mig")
        assert response.status_code in (403, 404)
    assert collection.current_slug() is None


@pytest.mark.parametrize(
    "typed,code",
    [("no_good", "format"), ("ab", "format"), ("Admin", "reserved"), ("support", "reserved")],
)
def test_a_refused_name_is_a_400_on_the_slug_field_carrying_the_code(client_of, typed, code):
    collection = CollectionFactory()
    response = _patch(client_of(collection.owner), collection, slug=typed)
    assert response.status_code == 400
    assert response.data == {"slug": [code]}


def test_a_name_another_collection_has_is_refused_as_taken(client_of):
    other = CollectionFactory()
    set_slug(other, "casa-del-mig")
    mine = CollectionFactory()
    response = _patch(client_of(mine.owner), mine, slug="Casa-Del-Mig")
    assert response.data == {"slug": ["taken"]}


def test_the_fourth_change_in_a_month_is_refused_as_limit(client_of):
    collection = CollectionFactory()
    client = client_of(collection.owner)
    for name in ("name-one", "name-two", "name-three"):
        assert _patch(client, collection, slug=name).status_code == 200
    assert _patch(client, collection, slug="name-four").data == {"slug": ["limit"]}


def test_too_many_aliases_is_refused_as_too_many(client_of):
    collection = CollectionFactory()
    start = timezone.now() - timedelta(days=2000)
    for i in range(11):
        set_slug(collection, f"name-{i:02d}", now=start + timedelta(days=40 * i))
    response = _patch(client_of(collection.owner), collection, slug="one-more")
    assert response.data == {"slug": ["too_many"]}


def test_an_empty_slug_removes_the_name(client_of):
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig")
    assert _patch(client_of(collection.owner), collection, slug="").status_code == 200
    assert collection.current_slug() is None


def test_an_edit_that_names_the_current_name_changes_nothing_and_logs_nothing(client_of):
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig")
    response = _patch(client_of(collection.owner), collection, slug="casa-del-mig", headline="New")
    assert response.status_code == 200
    assert collection.slug_changes.count() == 1


def test_a_refused_name_saves_nothing_else_of_the_same_edit(client_of):
    collection = CollectionFactory(headline="Before")
    response = _patch(client_of(collection.owner), collection, slug="admin", headline="After")
    assert response.status_code == 400
    collection.refresh_from_db()
    assert collection.headline == "Before"


def test_an_edit_that_does_not_mention_the_slug_leaves_it_alone(client_of):
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig")
    assert _patch(client_of(collection.owner), collection, headline="Other").status_code == 200
    assert collection.current_slug() == "casa-del-mig"


def test_the_creation_form_does_not_take_a_slug(client_of):
    owner = UserFactory()
    response = client_of(owner).post(
        "/api/v1/collections/", {"headline": "New one", "slug": "casa-del-mig"}, format="json"
    )
    assert response.status_code == 201
    assert response.data["slug"] is None
    assert CollectionSlug.objects.count() == 0


# --- reading it ------------------------------------------------------------------


def test_the_list_serves_each_current_name_without_a_query_per_collection(client_of):
    owner = UserFactory()
    client = client_of(owner)
    CollectionFactory(owner=owner)
    first = CollectionFactory(owner=owner)
    set_slug(first, "name-one")
    client.get("/api/v1/collections/")  # the first request of a session warms its caches
    with CaptureQueriesContext(connection) as small:
        client.get("/api/v1/collections/")
    for i in range(3):
        extra = CollectionFactory(owner=owner)
        set_slug(extra, f"extra-{i}")
    with CaptureQueriesContext(connection) as big:
        response = client.get("/api/v1/collections/")
    assert len(big) == len(small)
    rows = response.data["results"] if "results" in response.data else response.data
    assert "name-one" in {row["slug"] for row in rows}


def test_a_public_collection_serves_its_name_to_a_visitor_with_no_session(api_client):
    collection = CollectionFactory(visibility=Collection.Visibility.PUBLIC)
    set_slug(collection, "casa-del-mig")
    assert api_client.get(f"/api/v1/collections/{collection.code}/").data["slug"] == "casa-del-mig"


# --- is it free? -----------------------------------------------------------------


def _available(client, **params):
    return client.get("/api/v1/collections/slug-available/", params)


def test_the_availability_check_is_for_signed_in_people_only(api_client):
    assert _available(api_client, slug="casa-del-mig").status_code in (401, 403)


def test_a_free_name_is_available_and_comes_back_normalized(client_of):
    response = _available(client_of(UserFactory()), slug="  Casa-Del-Mig ")
    assert response.data == {"slug": "casa-del-mig", "available": True, "reason": None}


def test_a_name_another_collection_has_is_taken(client_of):
    set_slug(CollectionFactory(), "casa-del-mig")
    response = _available(client_of(UserFactory()), slug="casa-del-mig")
    assert response.data == {"slug": "casa-del-mig", "available": False, "reason": "taken"}


def test_a_reserved_name_and_a_malformed_one_say_why(client_of):
    client = client_of(UserFactory())
    assert _available(client, slug="admin").data["reason"] == "reserved"
    assert _available(client, slug="no_good").data["reason"] == "format"
    assert _available(client, slug="").data["reason"] == "format"


def test_a_name_with_the_products_name_inside_reads_as_reserved(client_of):
    response = _available(client_of(UserFactory()), slug="Oiueei-Soporte")
    assert response.data == {"slug": "oiueei-soporte", "available": False, "reason": "reserved"}


def test_a_quarantined_name_reads_as_taken(client_of):
    gone = CollectionFactory()
    set_slug(gone, "casa-del-mig")
    gone.delete()
    assert _available(client_of(UserFactory()), slug="casa-del-mig").data["reason"] == "taken"


def test_the_collections_own_current_name_and_aliases_count_as_available(client_of):
    collection = CollectionFactory()
    start = timezone.now() - timedelta(days=100)
    set_slug(collection, "old-name", now=start)
    set_slug(collection, "new-name", now=start + timedelta(days=40))
    client = client_of(collection.owner)
    for name in ("old-name", "new-name"):
        assert _available(client, slug=name, collection=collection.code).data["available"] is True
    # …and for someone who does not curate it the question is asked without it.
    other = client_of(UserFactory())
    assert _available(other, slug="old-name", collection=collection.code).data["reason"] == "taken"


def test_with_a_collection_the_limit_shows_up_in_the_answer(client_of):
    collection = CollectionFactory()
    for name in ("name-one", "name-two", "name-three"):
        set_slug(collection, name)
    response = _available(client_of(collection.owner), slug="name-four", collection=collection.code)
    assert response.data["reason"] == "limit"


@time_machine.travel(FROZEN, tick=False)
def test_the_availability_check_is_limited_per_user(client_of, settings):
    settings.RATELIMIT_ENABLE = True
    from django.core.cache import caches

    caches["default"].clear()
    client = client_of(UserFactory())
    statuses = [_available(client, slug="casa-del-mig").status_code for _ in range(31)]
    assert set(statuses[:30]) == {200}
    assert statuses[30] == 429


# --- which collection is it? -------------------------------------------------------


def _by_slug(client, slug):
    return client.get(f"/api/v1/collections/by-slug/{slug}/")


def test_a_public_name_resolves_for_a_visitor_with_no_session(api_client):
    collection = CollectionFactory(visibility=Collection.Visibility.PUBLIC)
    set_slug(collection, "casa-del-mig")
    response = _by_slug(api_client, "Casa-Del-Mig")
    assert response.status_code == 200
    assert response.data == {
        "code": collection.code,
        "kind": collection.kind,
        "slug": "casa-del-mig",
        "is_alias": False,
    }


def test_an_old_name_resolves_as_an_alias_and_names_the_current_one(api_client):
    collection = CollectionFactory(visibility=Collection.Visibility.PUBLIC)
    start = timezone.now() - timedelta(days=100)
    set_slug(collection, "old-name", now=start)
    set_slug(collection, "new-name", now=start + timedelta(days=40))
    response = _by_slug(api_client, "old-name")
    assert (response.data["slug"], response.data["is_alias"]) == ("new-name", True)


def test_a_closed_collection_answers_a_visitor_403_without_its_code_or_kind(api_client):
    collection = CollectionFactory(visibility=Collection.Visibility.PRIVATE)
    set_slug(collection, "casa-del-mig")
    response = _by_slug(api_client, "casa-del-mig")
    assert response.status_code == 403
    body = response.content.decode()
    assert collection.code not in body
    assert collection.kind not in body
    assert set(response.data) == {"detail"}


def test_a_closed_collection_answers_a_stranger_403_and_a_member_200(client_of):
    collection = CollectionFactory(visibility=Collection.Visibility.PRIVATE)
    set_slug(collection, "casa-del-mig")
    member = UserFactory()
    collection.invites.add(member)
    assert _by_slug(client_of(UserFactory()), "casa-del-mig").status_code == 403
    assert _by_slug(client_of(member), "casa-del-mig").data["code"] == collection.code


def test_an_inactive_collection_is_closed_to_everyone_but_its_owner(api_client, client_of):
    collection = CollectionFactory(
        visibility=Collection.Visibility.PUBLIC, status=Collection.Status.INACTIVE
    )
    set_slug(collection, "casa-del-mig")
    assert _by_slug(api_client, "casa-del-mig").status_code == 403
    assert _by_slug(client_of(collection.owner), "casa-del-mig").status_code == 200


def test_a_name_nobody_has_is_a_404(api_client):
    assert _by_slug(api_client, "nobody-home").status_code == 404
    assert _by_slug(api_client, "no_good").status_code == 404


@time_machine.travel(FROZEN, tick=False)
def test_a_visitor_who_asks_spends_the_anonymous_allowance(api_client, settings):
    settings.RATELIMIT_ENABLE = True
    settings.ANON_API_RATE = "3/m"
    collection = CollectionFactory(visibility=Collection.Visibility.PUBLIC)
    set_slug(collection, "casa-del-mig")
    statuses = [_by_slug(api_client, "casa-del-mig").status_code for _ in range(4)]
    assert statuses[:3] == [200, 200, 200]
    assert statuses[3] == 429


@time_machine.travel(FROZEN, tick=False)
def test_a_signed_in_reader_has_a_limit_of_their_own(client_of, settings):
    settings.RATELIMIT_ENABLE = True
    from django.core.cache import caches

    caches["default"].clear()
    collection = CollectionFactory(visibility=Collection.Visibility.PUBLIC)
    set_slug(collection, "casa-del-mig")
    client = client_of(UserFactory())
    statuses = [_by_slug(client, "casa-del-mig").status_code for _ in range(61)]
    assert set(statuses[:60]) == {200}
    assert statuses[60] == 429


# --- the account's copy -------------------------------------------------------------


def test_the_account_export_carries_each_owned_collections_name_and_aliases(client_of):
    owner = UserFactory()
    named = CollectionFactory(owner=owner)
    unnamed = CollectionFactory(owner=owner)
    start = timezone.now() - timedelta(days=100)
    set_slug(named, "old-name", now=start)
    set_slug(named, "new-name", now=start + timedelta(days=40))
    payload = client_of(owner).get("/api/v1/auth/export/")
    import json

    owned = {c["code"]: c for c in json.loads(payload.content)["collections_owned"]}
    assert (owned[named.code]["slug"], owned[named.code]["slug_aliases"]) == (
        "new-name",
        ["old-name"],
    )
    assert (owned[unnamed.code]["slug"], owned[unnamed.code]["slug_aliases"]) == (None, [])


def test_a_name_lost_to_a_race_after_validation_is_a_400_and_saves_nothing_else(client_of):
    from unittest import mock

    from core.services.collection_slugs import SlugRefused

    collection = CollectionFactory(headline="Before")
    with mock.patch("core.serializers.collection.set_slug", side_effect=SlugRefused("taken")):
        response = _patch(
            client_of(collection.owner), collection, slug="casa-del-mig", headline="After"
        )
    assert response.status_code == 400
    assert response.data == {"slug": ["taken"]}
    collection.refresh_from_db()
    assert collection.headline == "Before"
