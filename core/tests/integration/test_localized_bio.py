"""A person's headline and About may carry one text per language.

Stored as written, an inline ``{lang: text}`` map the reader's page resolves, with the
limit counted per language. Anything that is not a strict map is prose.
"""

import json

import pytest

ES_CA_EN = ("es", "ca", "en")


def _map(length):
    return json.dumps({lang: lang[0] * length for lang in ES_CA_EN})


def _put(client, user, body):
    return client.put(f"/api/v1/users/{user.code}/", body, format="json")


@pytest.mark.django_db
class TestLocalizedBio:
    def test_a_map_is_stored_and_read_back_as_written(self, authenticated_client, user):
        headline = json.dumps({"es": "Vecina", "ca": "Veïna", "en": "Neighbour"})
        about = json.dumps({"es": "## Hola", "ca": "## Bon dia", "en": "## Hello"})

        res = _put(authenticated_client, user, {"headline": headline, "about": about})

        assert res.status_code == 200, res.data
        assert (res.data["headline"], res.data["about"]) == (headline, about)
        user.refresh_from_db()
        assert (user.headline, user.about) == (headline, about)

    @pytest.mark.parametrize("field,limit", [("headline", 64), ("about", 2000)])
    def test_each_language_has_the_whole_limit(self, authenticated_client, user, field, limit):
        value = _map(limit)  # three times the limit in all

        res = _put(authenticated_client, user, {field: value})

        assert res.status_code == 200, res.data
        user.refresh_from_db()
        assert getattr(user, field) == value

    @pytest.mark.parametrize("field,limit", [("headline", 64), ("about", 2000)])
    def test_one_language_over_the_limit_is_refused(self, authenticated_client, user, field, limit):
        value = json.dumps({"es": "bien", "ca": "x" * (limit + 1)})

        res = _put(authenticated_client, user, {field: value})

        assert res.status_code == 400
        assert "ca" in str(res.data)
        user.refresh_from_db()
        assert getattr(user, field) == ""

    @pytest.mark.parametrize("field", ["headline", "about"])
    def test_markup_inside_a_language_is_refused(self, authenticated_client, user, field):
        res = _put(authenticated_client, user, {field: json.dumps({"es": "<b>hola</b>"})})

        assert res.status_code == 400

    @pytest.mark.parametrize(
        "prose",
        ['{"es": }', '{"fr": "Bonjour"}', "{llaves} de la abuela"],
    )
    def test_prose_with_braces_is_just_text(self, authenticated_client, user, prose):
        res = _put(authenticated_client, user, {"headline": prose, "about": prose})

        assert res.status_code == 200, res.data
        assert (res.data["headline"], res.data["about"]) == (prose, prose)

    def test_prose_keeps_the_limit_it_had(self, authenticated_client, user):
        assert _put(authenticated_client, user, {"headline": "x" * 65}).status_code == 400
        assert _put(authenticated_client, user, {"about": "x" * 2001}).status_code == 400

    def test_my_data_export_carries_what_is_stored(self, authenticated_client, user):
        user.headline = json.dumps({"es": "Vecina", "en": "Neighbour"})
        user.save(update_fields=["headline"])

        res = authenticated_client.get("/api/v1/auth/export/")

        assert res.status_code == 200
        assert res.json()["profile"]["headline"] == user.headline
