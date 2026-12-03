"""The web address of a collection (``/c/<name>``): the rules ``set_slug`` enforces.

One writer, ``core.services.collection_slugs.set_slug``; these tests drive it and
read the rows it leaves. Time is pinned with ``time_machine`` wherever a window or a
quarantine is measured.
"""

import hashlib
from datetime import datetime, timedelta, timezone
from unittest import mock

import pytest
import time_machine
from django.db import IntegrityError, connection
from django.test.utils import CaptureQueriesContext

from core.models import Collection, CollectionSlug, CollectionSlugChange, RetiredSlug
from core.services.collection_slugs import (
    SLUG_MAX_ALIASES,
    SlugRefused,
    recently_named,
    resolve_slug,
    set_slug,
    slug_refusal,
)
from core.tests.factories import CollectionFactory, UserFactory
from core.validators import RESERVED_COLLECTION_SLUGS

pytestmark = pytest.mark.django_db

T0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)


def _refused(collection, raw, **kwargs):
    with pytest.raises(SlugRefused) as caught:
        set_slug(collection, raw, **kwargs)
    return caught.value.code


def _rename(collection, *names, start=T0, step=timedelta(days=40)):
    """Take each name in turn, far enough apart not to meet the limit."""
    for i, name in enumerate(names):
        set_slug(collection, name, now=start + i * step)


# --- the format and the reserved words ------------------------------------------


def test_a_name_with_the_wrong_shape_is_refused_as_format():
    assert _refused(CollectionFactory(), "no_good") == "format"


@pytest.mark.parametrize("word", sorted(RESERVED_COLLECTION_SLUGS))
def test_a_reserved_word_is_refused_whatever_its_case(word):
    # Every word that is also a valid shape; the shorter ones fail the format first.
    collection = CollectionFactory()
    code = _refused(collection, word.upper())
    assert code == ("format" if len(word) < 3 else "reserved")


def test_a_reserved_word_is_judged_after_normalizing():
    assert _refused(CollectionFactory(), "  Oiueei ") == "reserved"


PRODUCT_NAME_INSIDE = ("oiueei-soporte", "ayuda-oiueei", "mioiueei")


@pytest.mark.parametrize("name", PRODUCT_NAME_INSIDE)
def test_a_name_with_the_products_name_inside_is_reserved_for_a_collection(name):
    collection = CollectionFactory()
    assert _refused(collection, name.upper()) == "reserved"
    assert collection.current_slug() is None


@pytest.mark.parametrize("name", PRODUCT_NAME_INSIDE)
def test_a_name_with_the_products_name_inside_is_reserved_for_anyone(name):
    assert slug_refusal(name, None) == "reserved"


def _named_before_the_rule(collection, name, *, is_current=True):
    """A name taken before names with the product's name inside were refused."""
    return CollectionSlug.objects.create(collection=collection, slug=name, is_current=is_current)


def test_a_collection_already_named_with_the_products_name_keeps_it_and_saves_it_again():
    collection = CollectionFactory()
    _named_before_the_rule(collection, "mioiueei")
    assert slug_refusal("mioiueei", collection) is None
    assert set_slug(collection, "MiOiueei") is None
    assert collection.current_slug() == "mioiueei"
    assert not CollectionSlugChange.objects.filter(collection=collection).exists()


def test_going_back_to_an_own_alias_with_the_products_name_is_refused():
    collection = CollectionFactory()
    _named_before_the_rule(collection, "ayuda-oiueei", is_current=False)
    set_slug(collection, "casa-del-mig", now=T0)
    assert _refused(collection, "ayuda-oiueei", now=T0 + timedelta(days=40)) == "reserved"
    assert collection.current_slug() == "casa-del-mig"


# --- taking, renaming, going back ----------------------------------------------


def test_the_first_name_becomes_current_and_leaves_a_change():
    collection = CollectionFactory()
    change = set_slug(collection, "  Casa-Del-Mig ", now=T0)
    assert collection.current_slug() == "casa-del-mig"
    assert (change.slug, change.previous, change.at) == ("casa-del-mig", "", T0)


def test_a_name_another_collection_has_is_taken_even_in_other_letters():
    CollectionFactory()
    first, second = CollectionFactory(), CollectionFactory()
    set_slug(first, "casa-del-mig")
    assert _refused(second, "CASA-del-MIG") == "taken"
    assert second.current_slug() is None


def test_a_name_another_collection_keeps_as_an_alias_is_taken():
    first, second = CollectionFactory(), CollectionFactory()
    _rename(first, "old-name", "new-name")
    assert _refused(second, "old-name") == "taken"


def test_asking_without_writing_says_taken_for_another_collections_name():
    # The availability check asks `slug_refusal` and never reaches the insert, so the
    # answer cannot lean on the unique index to notice.
    first, second = CollectionFactory(), CollectionFactory()
    set_slug(first, "casa-del-mig")
    assert slug_refusal("Casa-Del-Mig", second) == "taken"
    assert slug_refusal("Casa-Del-Mig", first) is None
    assert slug_refusal("free-name", second) is None


def test_renaming_keeps_the_old_name_serving_the_collection_as_an_alias():
    collection = CollectionFactory()
    _rename(collection, "old-name", "new-name")
    assert collection.current_slug() == "new-name"
    assert resolve_slug("old-name") == (collection, True)
    assert resolve_slug("new-name") == (collection, False)


def test_going_back_to_an_own_alias_makes_it_current_without_a_new_row():
    collection = CollectionFactory()
    _rename(collection, "first-one", "second-one", "first-one")
    assert collection.current_slug() == "first-one"
    assert collection.slugs.count() == 2
    assert collection.slug_changes.count() == 3


def test_removing_the_name_turns_it_into_an_alias_and_logs_the_removal():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    change = set_slug(collection, "", now=T0 + timedelta(days=1))
    assert collection.current_slug() is None
    assert collection.public_path() == collection.path()
    assert resolve_slug("casa-del-mig") == (collection, True)
    assert (change.slug, change.previous) == ("", "casa-del-mig")


def test_naming_a_collection_what_it_already_is_changes_and_records_nothing():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    assert set_slug(collection, "CASA-del-mig", now=T0 + timedelta(days=1)) is None
    assert collection.slug_changes.count() == 1


def test_removing_a_name_it_does_not_have_changes_nothing():
    collection = CollectionFactory()
    assert set_slug(collection, "  ") is None
    assert CollectionSlugChange.objects.count() == 0


def test_removing_a_name_it_does_not_have_is_never_refused_even_at_the_limit():
    """The settings form sends the empty field with every save: a collection that
    spent its three changes ending with no name must still be able to save."""
    collection = CollectionFactory()
    set_slug(collection, "name-one", now=T0)
    set_slug(collection, "name-two", now=T0 + timedelta(days=1))
    set_slug(collection, "", now=T0 + timedelta(days=2))
    assert set_slug(collection, "", now=T0 + timedelta(days=3)) is None
    assert collection.slug_changes.count() == 3


def test_a_name_unknown_or_malformed_resolves_to_nothing():
    assert resolve_slug("nobody-home") is None
    assert resolve_slug("no good") is None


def test_the_database_allows_one_current_name_per_collection():
    collection = CollectionFactory()
    CollectionSlug.objects.create(slug="one-name", collection=collection, is_current=True)
    with pytest.raises(IntegrityError):
        CollectionSlug.objects.create(slug="two-name", collection=collection, is_current=True)


def test_a_race_for_the_same_name_is_reported_as_taken():
    collection = CollectionFactory()
    # The name looked free when judged; the insert is what lost the race.
    with mock.patch.object(CollectionSlug.objects, "create", side_effect=IntegrityError):
        assert _refused(collection, "casa-del-mig") == "taken"
    assert collection.current_slug() is None
    assert CollectionSlugChange.objects.count() == 0


def test_a_refused_name_leaves_the_current_one_where_it_was():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    assert _refused(collection, "admin", now=T0 + timedelta(days=1)) == "reserved"
    assert collection.current_slug() == "casa-del-mig"


# --- the limits ----------------------------------------------------------------


def test_the_fourth_change_within_thirty_days_is_refused_and_passes_after_31():
    collection = CollectionFactory()
    for i, name in enumerate(["name-one", "name-two", "name-three"]):
        set_slug(collection, name, now=T0 + timedelta(days=i))
    assert _refused(collection, "name-four", now=T0 + timedelta(days=10)) == "limit"
    set_slug(collection, "name-four", now=T0 + timedelta(days=2) + timedelta(days=31))
    assert collection.current_slug() == "name-four"


def test_the_window_is_rolling_so_an_old_change_stops_counting_first():
    collection = CollectionFactory()
    set_slug(collection, "name-one", now=T0)
    set_slug(collection, "name-two", now=T0 + timedelta(days=20))
    set_slug(collection, "name-three", now=T0 + timedelta(days=21))
    # Day 31: the first change has left the window, the other two have not.
    set_slug(collection, "name-four", now=T0 + timedelta(days=31))
    assert collection.current_slug() == "name-four"


def test_removing_the_name_counts_as_a_change():
    collection = CollectionFactory()
    set_slug(collection, "name-one", now=T0)
    set_slug(collection, "name-two", now=T0 + timedelta(days=1))
    set_slug(collection, "", now=T0 + timedelta(days=2))
    assert _refused(collection, "name-three", now=T0 + timedelta(days=3)) == "limit"


def test_going_back_to_an_alias_is_still_a_change_for_the_limit():
    collection = CollectionFactory()
    for i, name in enumerate(["name-one", "name-two", "name-three"]):
        set_slug(collection, name, now=T0 + timedelta(days=i))
    assert _refused(collection, "name-one", now=T0 + timedelta(days=5)) == "limit"


def test_a_name_that_would_pass_the_limit_still_fails_on_format_first():
    collection = CollectionFactory()
    for i, name in enumerate(["name-one", "name-two", "name-three"]):
        set_slug(collection, name, now=T0 + timedelta(days=i))
    assert slug_refusal("no_good", collection, now=T0 + timedelta(days=5)) == "format"


def test_a_new_name_is_refused_once_the_old_ones_would_exceed_ten_aliases():
    collection = CollectionFactory()
    names = [f"name-{i:02d}" for i in range(SLUG_MAX_ALIASES + 1)]
    _rename(collection, *names)  # ten aliases and a current one
    assert collection.slugs.filter(is_current=False).count() == SLUG_MAX_ALIASES
    later = T0 + timedelta(days=1000)
    assert _refused(collection, "one-more", now=later) == "too_many"
    assert collection.current_slug() == names[-1]


def test_with_ten_aliases_going_back_to_an_own_alias_is_still_allowed():
    collection = CollectionFactory()
    names = [f"name-{i:02d}" for i in range(SLUG_MAX_ALIASES + 1)]
    _rename(collection, *names)
    set_slug(collection, names[0], now=T0 + timedelta(days=1000))
    assert collection.current_slug() == names[0]


def test_a_collection_with_no_name_and_ten_aliases_may_still_take_a_new_one():
    """With no current name nothing becomes an alias, so ten stay ten."""
    collection = CollectionFactory()
    names = [f"name-{i:02d}" for i in range(SLUG_MAX_ALIASES)]
    _rename(collection, *names)
    set_slug(collection, "", now=T0 + timedelta(days=1000))
    assert collection.slugs.filter(is_current=False).count() == SLUG_MAX_ALIASES
    set_slug(collection, "one-more", now=T0 + timedelta(days=1100))
    assert collection.current_slug() == "one-more"


def test_removing_the_name_of_a_full_collection_is_allowed_but_a_new_one_still_is_not():
    collection = CollectionFactory()
    names = [f"name-{i:02d}" for i in range(SLUG_MAX_ALIASES + 1)]
    _rename(collection, *names)
    set_slug(collection, "", now=T0 + timedelta(days=1000))
    assert collection.current_slug() is None
    assert _refused(collection, "one-more", now=T0 + timedelta(days=1100)) == "too_many"
    set_slug(collection, names[3], now=T0 + timedelta(days=1100))
    assert collection.current_slug() == names[3]


# --- quarantine ----------------------------------------------------------------


def _digest(name):
    return hashlib.sha256(name.encode()).hexdigest()


def test_deleting_a_name_quarantines_it_by_digest_and_keeps_no_text():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    with time_machine.travel(T0, tick=False):
        collection.slugs.get(slug="casa-del-mig").delete()
    retired = RetiredSlug.objects.get()
    assert retired.digest == _digest("casa-del-mig")
    assert retired.until == T0 + timedelta(days=90)
    stored = [str(v) for v in RetiredSlug.objects.values_list(flat=True)]
    assert not any("casa-del-mig" in value for value in stored)


def test_deleting_the_collection_quarantines_all_its_names():
    collection = CollectionFactory()
    _rename(collection, "name-one", "name-two")
    collection.delete()
    assert set(RetiredSlug.objects.values_list("digest", flat=True)) == {
        _digest("name-one"),
        _digest("name-two"),
    }
    assert CollectionSlugChange.objects.count() == 0


def test_deleting_the_account_quarantines_the_names_of_its_collections():
    owner = UserFactory()
    set_slug(CollectionFactory(owner=owner), "casa-del-mig", now=T0)
    owner.delete()
    assert RetiredSlug.objects.filter(digest=_digest("casa-del-mig")).exists()
    assert CollectionSlug.objects.count() == 0


def test_a_quarantined_name_is_taken_for_everyone_until_it_ends():
    first, second = CollectionFactory(), CollectionFactory()
    set_slug(first, "casa-del-mig", now=T0)
    with time_machine.travel(T0, tick=False):
        first.slugs.get().delete()
    assert _refused(second, "casa-del-mig", now=T0 + timedelta(days=89)) == "taken"
    set_slug(second, "casa-del-mig", now=T0 + timedelta(days=91))
    assert second.current_slug() == "casa-del-mig"


def test_a_name_in_quarantine_blocks_only_itself():
    first, second = CollectionFactory(), CollectionFactory()
    set_slug(first, "casa-del-mig", now=T0)
    with time_machine.travel(T0, tick=False):
        first.slugs.get().delete()
    set_slug(second, "casa-de-dalt", now=T0 + timedelta(days=1))
    assert second.current_slug() == "casa-de-dalt"


def test_the_quarantine_ends_for_the_one_who_released_it_too():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    with time_machine.travel(T0, tick=False):
        collection.slugs.get().delete()
    assert _refused(collection, "casa-del-mig", now=T0 + timedelta(days=1)) == "taken"


def test_releasing_a_name_again_never_shortens_a_longer_quarantine():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    RetiredSlug.objects.all().delete()
    RetiredSlug.objects.create(digest=_digest("casa-del-mig"), until=T0 + timedelta(days=400))
    with time_machine.travel(T0, tick=False):
        collection.slugs.get().delete()
    assert RetiredSlug.objects.get().until == T0 + timedelta(days=400)


def test_releasing_a_name_again_lengthens_a_shorter_quarantine():
    collection = CollectionFactory()
    set_slug(collection, "casa-del-mig", now=T0)
    RetiredSlug.objects.create(digest=_digest("casa-del-mig"), until=T0 + timedelta(days=5))
    with time_machine.travel(T0, tick=False):
        collection.slugs.get().delete()
    assert RetiredSlug.objects.get().until == T0 + timedelta(days=90)


# --- reading -------------------------------------------------------------------


def test_public_path_is_the_name_when_there_is_one_and_the_route_when_not():
    collection = CollectionFactory()
    assert collection.public_path() == collection.path()
    set_slug(collection, "casa-del-mig")
    assert collection.public_path() == "/c/casa-del-mig"


def test_a_listing_with_the_prefetch_reads_every_current_name_in_one_query():
    from django.db.models import Prefetch

    for i in range(4):
        set_slug(CollectionFactory(), f"name-{i:02d}", now=T0)
    _rename(CollectionFactory(), "old-name", "new-name")
    prefetch = Prefetch("slugs", queryset=CollectionSlug.objects.filter(is_current=True))
    with CaptureQueriesContext(connection) as queries:
        collections = list(Collection.objects.prefetch_related(prefetch))
        names = sorted(c.current_slug() or "" for c in collections)
    assert len(queries) == 2
    assert "old-name" not in names and "new-name" in names


def test_recently_named_is_half_open_and_leaves_nothing_out():
    onboarding = CollectionFactory(is_onboarding=True)
    plain = CollectionFactory()
    set_slug(onboarding, "inside-one", now=T0)
    set_slug(plain, "at-the-end", now=T0 + timedelta(days=7))
    set_slug(plain, "before-it", now=T0 - timedelta(seconds=1))
    rows = recently_named(T0, T0 + timedelta(days=7))
    # the change at the start is in, the one a second earlier and the one at the end are out
    assert [(r["slug"], r["previous"]) for r in rows] == [("inside-one", "")]
    row = rows[0]
    assert row["at"] == T0
    assert row["collection_code"] == onboarding.code
    assert row["kind"] == onboarding.kind
    assert row["visibility"] == onboarding.visibility
    assert row["owner_code"] == onboarding.owner_id
    assert row["is_onboarding"] is True


def test_recently_named_orders_by_time_and_carries_the_previous_name():
    collection = CollectionFactory()
    set_slug(collection, "name-one", now=T0 + timedelta(hours=1))
    set_slug(collection, "name-two", now=T0 + timedelta(hours=2))
    other = CollectionFactory()
    set_slug(other, "name-nine", now=T0)
    rows = recently_named(T0, T0 + timedelta(days=1))
    assert [(r["slug"], r["previous"]) for r in rows] == [
        ("name-nine", ""),
        ("name-one", ""),
        ("name-two", "name-one"),
    ]
