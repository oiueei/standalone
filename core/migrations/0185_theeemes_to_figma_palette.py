from django.db import migrations

# Ten of the twelve curated palettes take the colours of the design (Engel and Spåra
# stay as they are), and 5BC8W6 is renamed Tiili: in some databases its name was
# stored HTML-escaped (`M&amp;V`) and the palette selector showed it that way. Only
# the roles listed per row change. A row that does not exist is skipped.
#
# Each entry is code -> {role: (before, after)}.
CHANGES = {
    "5BC8W6": {
        "color_01": ("summer", "brick"),
        "color_02": ("black-5", "gold-medium-light"),
        "color_06": ("black", "white"),
    },
    "M377RO": {"color_02": ("suomenlinna-medium-light", "silver-medium-light")},
    "K3SS44": {"color_02": ("engel-medium-light", "metro-medium-light")},
    "S0M0UU": {"color_02": ("engel-medium-light", "summer-medium-light")},
    "BUU331": {
        "color_02": ("suomenlinna-medium-light", "fog-medium-light"),
        "color_03": ("copper", "suomenlinna"),
    },
    "SU0M3N": {
        "color_02": ("bus-medium-light", "copper-medium-light"),
        "color_03": ("bus", "coat-of-arms"),
    },
    "H00774": {
        "color_01": ("gold", "silver"),
        "color_02": ("bus-medium-light", "suomenlinna-medium-light"),
        "color_03": ("silver", "bus"),
        "color_05": ("black", "white"),
    },
    "K0P4R1": {
        "color_02": ("fog-medium-light", "brick-medium-light"),
        "color_03": ("suomenlinna", "engel"),
    },
    "KU11T4": {"color_02": ("fog-medium-light", "coat-of-arms-medium-light")},
    "V44K0N": {
        "color_01": ("summer", "coat-of-arms"),
        "color_02": ("fog-medium-light", "tram-medium-light"),
        "color_03": ("suomenlinna", "silver"),
        "color_06": ("black", "white"),
    },
}

RENAMED = "5BC8W6"
NAME_BEFORE = "M&V"
NAME_AFTER = "Tiili"


def _apply(apps, side, name):
    Theeeme = apps.get_model("core", "Theeeme")
    for code, roles in CHANGES.items():
        values = {role: pair[side] for role, pair in roles.items()}
        if code == RENAMED:
            values["name"] = name
        Theeeme.objects.filter(code=code).update(**values)


def to_figma(apps, schema_editor):
    _apply(apps, 1, NAME_AFTER)


def back(apps, schema_editor):
    _apply(apps, 0, NAME_BEFORE)


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0184_google_calendar"),
    ]

    operations = [
        migrations.RunPython(to_figma, back),
    ]
