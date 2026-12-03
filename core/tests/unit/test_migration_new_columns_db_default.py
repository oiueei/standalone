"""A column added to a table that already has rows carries a database default.

Heroku runs ``migrate`` in the release phase while the previous release's dynos are
still serving. Their models do not know the new column, so every INSERT they make
leaves it out; a NOT NULL column with no default at the database level fails each of
those inserts until the new release takes over. The rule the project follows since
0176 is therefore that an ``AddField`` is either nullable or carries ``db_default``
(a Python ``default`` is not enough: the old code never runs it).

The test reads each migration module from 0176 on and judges every ``AddField`` in
it. A many-to-many field adds a table, not a column, and is left out. An older
migration is not judged: several predate the rule and are already applied.
"""

import importlib
import pkgutil

import pytest
from django.db import migrations
from django.db.models import NOT_PROVIDED

import core.migrations

FIRST_JUDGED = 176


def _added_columns():
    found = []
    for module_info in pkgutil.iter_modules(core.migrations.__path__):
        name = module_info.name
        if not name[:4].isdigit() or int(name[:4]) < FIRST_JUDGED:
            continue
        module = importlib.import_module(f"core.migrations.{name}")
        for operation in module.Migration.operations:
            if isinstance(operation, migrations.AddField) and not operation.field.many_to_many:
                found.append((name, operation))
    return sorted(found, key=lambda pair: pair[0])


ADDED = _added_columns()


def test_the_judged_migrations_are_found():
    """Without this a wrong path or prefix would make the check below judge nothing."""
    assert {name for name, _ in ADDED} >= {
        "0176_booking_quantity",
        "0181_lending_terms",
        "0186_google_calendar_event_ended",
    }


@pytest.mark.parametrize(
    "migration,operation",
    ADDED,
    ids=[f"{name}:{op.model_name}.{op.name}" for name, op in ADDED],
)
def test_a_new_column_is_nullable_or_has_a_database_default(migration, operation):
    field = operation.field
    assert field.null or field.db_default is not NOT_PROVIDED, (
        f"{migration} adds {operation.model_name}.{operation.name} as NOT NULL with no "
        "db_default: the previous release's dynos insert without naming it while the "
        "release phase runs"
    )
