"""0193 widens ``User.headline`` and ``User.about`` so each can hold a text per language."""

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

BEFORE = [("core", "0192_collection_search_listed")]
AFTER = [("core", "0193_user_bio_per_language")]

pytestmark = pytest.mark.django_db(transaction=True)


def _migrate(targets):
    executor = MigrationExecutor(connection)
    executor.migrate(targets)
    executor.loader.build_graph()
    return executor.loader.project_state(targets).apps.get_model("core", "User")


@pytest.fixture
def at_before():
    """Land on 0192, and always come back to the latest migration."""
    try:
        yield _migrate(BEFORE)
    finally:
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())


def test_the_bio_columns_are_widened_and_keep_what_they_held(at_before):
    user_before = at_before
    user_before.objects.create(
        code="BIOMIG",
        email="biomig@your-domain.test",
        headline="h" * 64,
        about="a" * 2000,
    )

    user_after = _migrate(AFTER)

    headline, about = (user_after._meta.get_field(name) for name in ("headline", "about"))
    assert (headline.max_length, about.get_internal_type()) == (256, "TextField")
    row = user_after.objects.get(code="BIOMIG")
    assert (row.headline, row.about) == ("h" * 64, "a" * 2000)
