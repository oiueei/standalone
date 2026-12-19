from django.db import migrations

# Tiili's code changes from 5BC8W6 to T11171, like the other curated palettes that
# spell their name in their code. `Collection.theeeme` is a PROTECT foreign key on
# `Theeeme.code`, so the new row is created first, the collections are pointed at
# it, and only then is the old row deleted: no collection ever points at a row that
# does not exist. A database without the row is left alone.

OLD = "5BC8W6"
NEW = "T11171"
COLORS = ("color_01", "color_02", "color_03", "color_04", "color_05", "color_06")


def _rename(apps, source, target):
    Theeeme = apps.get_model("core", "Theeeme")
    Collection = apps.get_model("core", "Collection")
    row = Theeeme.objects.filter(code=source).first()
    if row is None:
        return
    values = {"name": row.name, **{color: getattr(row, color) for color in COLORS}}
    Theeeme.objects.update_or_create(code=target, defaults=values)
    Collection.objects.filter(theeeme_id=source).update(theeeme_id=target)
    Theeeme.objects.filter(code=source).delete()


def to_new_code(apps, schema_editor):
    _rename(apps, OLD, NEW)


def to_old_code(apps, schema_editor):
    _rename(apps, NEW, OLD)


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0193_user_bio_per_language"),
    ]

    operations = [
        migrations.RunPython(to_new_code, to_old_code),
    ]
