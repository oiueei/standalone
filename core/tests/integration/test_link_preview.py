"""The ``<head>`` of a shared link: what a preview card may say, and what it must not.

A chat app reads the HTML the server sends and runs no JavaScript. These tests hold
the two halves of ``core.services.link_preview``: a public collection, a thing in
one and a share link get a filled ``<head>``; everything a stranger could not read
on the page is answered with the **same bytes** as a neutral route, so a private
collection cannot be told from a code that does not exist.
"""

import json
import re

import pytest
from django.test import Client, override_settings
from django.utils.html import escape

from core.models import Collection, Thing, User
from core.services.email_texts import T
from core.services.link_preview import inject_preview, plain_description

HEAD = (
    "<!doctype html><html><head><title>OIUEEI</title></head>"
    '<body><div id="root"></div></body></html>'
)
TOKEN = "tok_preview_group_0123"
MEDIA = "https://media.your-domain.test"


@pytest.fixture
def built(tmp_path, db):
    dist = tmp_path / "frontend" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(HEAD, encoding="utf-8")
    with override_settings(BASE_DIR=tmp_path):
        yield tmp_path


@pytest.fixture
def owner(db):
    return User.objects.create(code="PRVOW1", email="lele14@your-domain.test", name="Owner")


def _collection(owner, code="PUB001", **fields):
    fields.setdefault("headline", "The street")
    fields.setdefault("description", "Things we share")
    fields.setdefault("status", Collection.Status.ACTIVE)
    fields.setdefault("visibility", Collection.Visibility.PUBLIC)
    return Collection.objects.create(code=code, owner=owner, **fields)


def _thing(owner, collection, code="THG001", **fields):
    fields.setdefault("headline", "Drill")
    thing = Thing.objects.create(code=code, owner=owner, **fields)
    collection.things.add(thing)
    return thing


def _body(path):
    return Client().get(path).content.decode()


def _root(path):
    """What `#root` holds before React mounts: the text a crawler with no JavaScript reads."""
    body = _body(path)
    start = body.index('<div id="root">') + len('<div id="root">')
    return body[start : body.index("</div>", start)]


def _neutral():
    """The site's card: what a page with no preview of its own is answered with."""
    return _body("/nowhere/at-all")


class TestACollection:
    def test_a_public_collection_names_itself(self, built, owner):
        _collection(owner)

        body = Client().get("/stall/PUB001", HTTP_HOST="testserver").content.decode()

        assert "<title>The street — OIUEEI</title>" in body
        assert '<meta property="og:title" content="The street">' in body
        assert '<meta property="og:description" content="Things we share">' in body
        assert '<meta name="description" content="Things we share">' in body
        assert '<meta property="og:url" content="http://testserver/stall/PUB001">' in body
        assert '<meta property="og:site_name" content="OIUEEI">' in body

    @override_settings(MEDIA_PUBLIC_BASE_URL=MEDIA)
    def test_a_photo_becomes_the_card_image(self, built, owner):
        _collection(owner, thumbnail="oiueei/u/cover.webp")

        body = _body("/stall/PUB001")

        assert f'<meta property="og:image" content="{MEDIA}/oiueei/u/cover.webp">' in body
        assert "summary_large_image" in body

    @override_settings(MEDIA_PUBLIC_BASE_URL=MEDIA)
    def test_without_a_photo_there_is_no_image_at_all(self, built, owner):
        _collection(owner)

        body = _body("/stall/PUB001")

        assert "og:image" not in body
        assert "summary_large_image" not in body
        assert '<meta name="twitter:card" content="summary">' in body

    def test_the_join_page_carries_the_same_preview(self, built, owner):
        _collection(owner)

        assert "<title>The street — OIUEEI</title>" in _body("/stall/PUB001/join")
        assert "<title>The street — OIUEEI</title>" in _body("/stall/PUB001/join/")

    @pytest.mark.parametrize("kind", ["STALL", "LIBRARY", "SHED"])
    def test_a_description_less_collection_is_described_by_its_kind(self, built, owner, kind):
        _collection(owner, description="", kind=kind)
        sentence = T(f"kind_what_{kind}", "en")

        body = _body(f"/{kind.lower()}/PUB001")

        assert f'<meta property="og:description" content="{escape(sentence)}">' in body
        assert f'<meta name="description" content="{escape(sentence)}">' in body

    def test_the_sentence_of_the_kind_speaks_the_collections_language(self, built, owner):
        _collection(owner, description="", kind="LIBRARY", language="es")

        body = _body("/library/PUB001")

        assert f'content="{escape(T("kind_what_LIBRARY", "es"))}"' in body

    def test_with_a_description_of_its_own_the_kind_says_nothing(self, built, owner):
        _collection(owner, kind="LIBRARY")

        body = _body("/library/PUB001")

        assert '<meta name="description" content="Things we share">' in body
        assert T("kind_what_LIBRARY", "en") not in body

    @pytest.mark.parametrize(
        "language,expected",
        [("ca", "Els carrers"), ("", "Las calles"), ("en", "Las calles")],
    )
    def test_the_collections_own_language_picks_the_text(self, built, owner, language, expected):
        _collection(owner, headline='{"es": "Las calles", "ca": "Els carrers"}', language=language)

        assert f"<title>{expected} — OIUEEI</title>" in _body("/stall/PUB001")


class TestAShareLinkWithNoDescription:
    def test_it_is_described_by_its_kind_and_carries_no_photo(self, built, owner):
        _collection(
            owner, description="", kind="SHED", share_token=TOKEN, thumbnail="oiueei/u/cover.webp"
        )

        body = _body(f"/share/{TOKEN}")

        assert f'<meta name="description" content="{escape(T("kind_what_SHED", "en"))}">' in body
        assert "og:image" not in body


class TestEveryOtherPageCarriesTheSitesCard:
    """A page with no preview of its own is not left bare: whoever shares the
    address of the instance (`/`, `/login`) gets a card that says what OIUEEI is."""

    @pytest.mark.parametrize("path", ["/", "/login", "/me"])
    def test_the_front_door_and_the_other_pages_say_what_oiueei_is(self, built, db, path):
        body = _body(path)

        pitch = escape(T("generic_parent_pitch", "en"))
        assert f'<meta property="og:description" content="{pitch}">' in body
        assert f'<meta name="description" content="{pitch}">' in body
        title = f"OIUEEI · {T('site_tagline', 'en')}"
        assert f'<meta property="og:title" content="{escape(title)}">' in body
        assert f"<title>{escape(title)}</title>" in body
        assert "og:image" not in body

    def test_a_libraries_donate_page_is_served_with_the_sites_card(self, built, owner):
        """The "Donate things" page is a route of the SPA: a cold load answers it, and the
        card is the site's, never the collection's (it is no page a preview describes)."""
        _collection(owner, kind=Collection.Kind.LIBRARY)

        response = Client().get("/library/PUB001/donate")

        assert response.status_code == 200
        assert response.content.decode() == _neutral()

    @pytest.mark.parametrize("prefix", ["stall", "shed", "collections"])
    def test_the_donate_page_at_another_kinds_prefix_is_moved_to_the_libraries(
        self, built, owner, prefix
    ):
        _collection(owner, kind=Collection.Kind.LIBRARY)

        response = Client().get(f"/{prefix}/PUB001/donate")

        assert response.status_code == 301
        assert response["Location"] == "/library/PUB001/donate"

    @override_settings(EMAIL_LANGUAGE="es")
    def test_it_speaks_the_deployments_language(self, built, db):
        body = _body("/nowhere/at-all")

        assert f'content="{escape(T("generic_parent_pitch", "es"))}"' in body

    def test_it_asks_the_database_nothing(self, built, django_assert_num_queries):
        with django_assert_num_queries(0):
            Client().get("/nowhere/at-all")

    def test_a_private_collection_and_a_code_that_names_nothing_are_the_same_answer(
        self, built, owner
    ):
        _collection(owner, visibility=Collection.Visibility.PRIVATE)

        assert _body("/stall/PUB001") == _body("/stall/NOPE00")
        assert _body("/stall/PUB001").count("og:title") == 1

    def test_a_private_thing_and_a_share_link_that_name_nothing_are_too(self, built, owner):
        group = _collection(owner, visibility=Collection.Visibility.PRIVATE)
        _thing(owner, group)

        assert _body("/things/THG001") == _body("/things/NOPE00")
        assert _body("/share/nope") == _body("/nowhere/at-all")


class TestTheLanguageOfThePage:
    """`<html lang>` says the language the card speaks, for a crawler that runs no
    JavaScript (the browser's `detect-lang.js` still picks a person's own)."""

    @pytest.mark.parametrize("lang", ["en", "es", "ca"])
    def test_the_sites_card_speaks_the_deployments_language(self, built, db, lang):
        with override_settings(EMAIL_LANGUAGE=lang):
            body = _body("/nowhere/at-all")

        title = escape(f"OIUEEI · {T('site_tagline', lang)}")
        assert body.startswith(f'<!doctype html><html lang="{lang}"><head>')
        assert f"<title>{title}</title>" in body
        assert f'<meta property="og:title" content="{title}">' in body

    @override_settings(EMAIL_LANGUAGE="en")
    def test_a_group_in_another_language_says_its_own(self, built, owner):
        _collection(owner, headline='{"es": "Las calles", "ca": "Els carrers"}', language="ca")

        body = _body("/stall/PUB001")

        assert body.startswith('<!doctype html><html lang="ca"><head>')
        assert "<title>Els carrers — OIUEEI</title>" in body

    @override_settings(EMAIL_LANGUAGE="en")
    def test_a_name_read_in_spanish_for_want_of_the_groups_language_says_spanish(
        self, built, owner
    ):
        _collection(owner, headline='{"es": "Las calles", "ca": "Els carrers"}', language="en")

        assert _body("/stall/PUB001").startswith('<!doctype html><html lang="es"><head>')

    @override_settings(EMAIL_LANGUAGE="en")
    def test_a_plain_name_speaks_the_language_its_group_set(self, built, owner):
        _collection(owner, headline="El carrer", language="ca")

        assert _body("/stall/PUB001").startswith('<!doctype html><html lang="ca"><head>')

    @override_settings(EMAIL_LANGUAGE="es")
    def test_a_plain_name_with_no_language_set_speaks_the_deployments(self, built, owner):
        _collection(owner, language="")

        assert _body("/stall/PUB001").startswith('<!doctype html><html lang="es"><head>')

    def test_the_lang_the_page_was_built_with_is_replaced_not_doubled(self):
        html = '<html lang="en" class="x"><head><title>OIUEEI</title></head></html>'
        preview = {"title": "T", "description": "", "image": None, "lang": "ca"}

        out = inject_preview(html, preview, "http://x/")

        assert out.startswith('<html lang="ca" class="x"><head>')
        assert out.count("lang=") == 1


class TestTextForAReaderWithNoJavaScript:
    """A crawler that runs no JavaScript reads `#root`, empty in the built page: the
    card's own words go in it, escaped, and React replaces them when it mounts."""

    @override_settings(EMAIL_LANGUAGE="es")
    def test_the_sites_card_says_what_oiueei_is_and_links_sign_in_and_legal(self, built, db):
        root = _root("/nowhere/at-all")

        assert root == (
            "<main><h1>OIUEEI</h1>"
            f"<p>{escape(T('site_tagline', 'es'))}</p>"
            f"<p>{escape(T('generic_parent_pitch', 'es'))}</p>"
            f'<p><a href="/login">{escape(T("site_link_login", "es"))}</a> · '
            f'<a href="/legal">{escape(T("site_link_legal", "es"))}</a></p></main>'
        )

    def test_a_group_gives_its_name_and_description(self, built, owner):
        _collection(owner, description="Things **we** share")

        assert _root("/stall/PUB001") == "<main><h1>The street</h1><p>Things we share</p></main>"

    def test_a_thing_gives_its_name_and_description(self, built, owner):
        _thing(owner, _collection(owner), description="A good one")

        assert _root("/things/THG001") == "<main><h1>Drill</h1><p>A good one</p></main>"

    def test_a_share_link_gives_the_groups_name_and_nothing_more(self, built, owner):
        _collection(owner, visibility=Collection.Visibility.PRIVATE, share_token=TOKEN)

        assert _root(f"/share/{TOKEN}") == "<main><h1>The street</h1></main>"

    def test_an_owners_markup_is_text_in_the_page(self, built, owner):
        _collection(owner, headline="<b>Bold</b> & co", description="<img src=x onerror=1>")

        root = _root("/stall/PUB001")

        assert "<b>" not in root and "<img" not in root
        assert "<h1>&lt;b&gt;Bold&lt;/b&gt; &amp; co</h1>" in root

    def test_a_private_group_and_a_code_that_names_nothing_carry_the_same_text(self, built, owner):
        _collection(owner, visibility=Collection.Visibility.PRIVATE)

        assert _root("/stall/PUB001") == _root("/stall/NOPE00") == _root("/me")
        assert "The street" not in _root("/stall/PUB001")

    def test_a_page_without_an_empty_root_keeps_its_body(self):
        html = '<html><head><title>x</title></head><body><div id="app"></div></body></html>'
        preview = {"title": "T", "description": "d", "image": None}

        out = inject_preview(html, preview, "http://x/")

        assert out.endswith('<body><div id="app"></div></body></html>')


class TestTheAppsStructuredData:
    """The site's card describes the app as a schema.org `WebApplication`, for a
    search engine; a data block the browser runs nothing of."""

    @staticmethod
    def _ld(body):
        match = re.search(r'<script type="application/ld\+json">(.*?)</script>', body)
        return json.loads(match.group(1)) if match else None

    @override_settings(EMAIL_LANGUAGE="ca")
    def test_the_sites_card_says_what_the_app_is(self, built, db):
        assert self._ld(_body("/nowhere/at-all")) == {
            "@context": "https://schema.org",
            "@type": "WebApplication",
            "name": "OIUEEI",
            "url": "http://testserver/",
            "description": T("generic_parent_pitch", "ca"),
            "inLanguage": "ca",
            "applicationCategory": "LifestyleApplication",
            "operatingSystem": "Web",
            "license": "https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12",
            "isBasedOn": "https://github.com/oiueei/standalone",
        }

    def test_it_names_no_price(self, built, db):
        assert "offers" not in self._ld(_body("/")) and "price" not in _body("/")

    def test_a_groups_card_carries_none(self, built, owner):
        _collection(owner)

        assert self._ld(_body("/stall/PUB001")) is None

    def test_a_private_group_still_gets_the_same_bytes_with_it(self, built, owner):
        _collection(owner, visibility=Collection.Visibility.PRIVATE)

        assert _body("/stall/PUB001") == _body("/stall/NOPE00") == _neutral()
        assert self._ld(_body("/stall/PUB001"))["@type"] == "WebApplication"


class TestWhatAStrangerCannotSee:
    def test_a_private_collection_gets_the_same_page_as_a_code_that_names_nothing(
        self, built, owner
    ):
        _collection(owner, visibility=Collection.Visibility.PRIVATE)

        # The same bytes as a code that names nothing: not a hint of the group.
        assert _body("/stall/PUB001") == _body("/stall/NOPE00") == _neutral()
        assert _body("/stall/PUB001/join") == _body("/stall/NOPE00/join")
        assert "The street" not in _body("/stall/PUB001")
        assert "Things we share" not in _body("/stall/PUB001")

    def test_an_inactive_public_collection_gets_the_same_page_as_a_neutral_route(
        self, built, owner
    ):
        _collection(owner, status=Collection.Status.INACTIVE)

        assert _body("/stall/PUB001") == _neutral()

    def test_an_unknown_code_gets_the_sites_card(self, built, db):
        assert _body("/collections/NOPE00") == _neutral()
        assert _body("/things/NOPE00") == _neutral()
        assert _body("/share/nope") == _neutral()


class TestEveryKindHasItsOwnPrefix:
    @pytest.mark.parametrize("kind", ["STALL", "LIBRARY", "SHED"])
    def test_a_collection_and_its_thing_are_previewed_under_their_kinds_prefix(
        self, built, owner, kind
    ):
        group = _collection(owner, kind=kind)
        _thing(owner, group)
        prefix = kind.lower()

        assert "<title>The street — OIUEEI</title>" in _body(f"/{prefix}/PUB001")
        assert "<title>The street — OIUEEI</title>" in _body(f"/{prefix}/PUB001/join")
        assert "<title>Drill — OIUEEI</title>" in _body(f"/{prefix}/PUB001/things/THG001")

    @pytest.mark.parametrize("kind", ["STALL", "LIBRARY", "SHED"])
    def test_a_private_one_gets_the_sites_card_under_every_prefix(self, built, owner, kind):
        _collection(owner, kind=kind, visibility=Collection.Visibility.PRIVATE)

        assert _body(f"/{kind.lower()}/PUB001") == _neutral()

    def test_the_old_prefix_reaches_the_preview_only_for_a_code_that_exists_nowhere(
        self, built, db
    ):
        assert _body("/collections/NOPE00") == _neutral()


class TestAThing:
    def test_both_routes_carry_the_things_own_data(self, built, owner):
        _thing(
            owner, _collection(owner, language="ca"), headline='{"es": "Taladro", "ca": "Trepant"}'
        )

        for path in ("/things/THG001", "/stall/PUB001/things/THG001"):
            body = _body(path)
            assert "<title>Trepant — OIUEEI</title>" in body, path
            assert '<meta property="og:title" content="Trepant">' in body, path

    def test_an_inactive_thing_gets_the_sites_card(self, built, owner):
        _thing(owner, _collection(owner), status=Thing.Status.INACTIVE)

        assert _body("/things/THG001") == _neutral()
        assert _body("/stall/PUB001/things/THG001") == _neutral()

    def test_a_thing_of_a_private_collection_gets_the_sites_card(self, built, owner):
        _thing(owner, _collection(owner, visibility=Collection.Visibility.PRIVATE))

        assert _body("/things/THG001") == _neutral()

    def test_the_things_other_pages_are_not_previewed(self, built, owner):
        _thing(owner, _collection(owner))

        # Its request page needs a session: the site's text, and no index.
        assert _body("/things/THG001/request") == _body("/me")


class TestAShareLink:
    @override_settings(MEDIA_PUBLIC_BASE_URL=MEDIA)
    def test_a_private_group_gives_name_and_description_but_never_the_photo(self, built, owner):
        _collection(
            owner,
            visibility=Collection.Visibility.PRIVATE,
            share_token=TOKEN,
            thumbnail="oiueei/u/cover.webp",
        )

        body = _body(f"/share/{TOKEN}")

        assert "<title>The street — OIUEEI</title>" in body
        assert '<meta property="og:description" content="Things we share">' in body
        assert "og:image" not in body
        assert "summary_large_image" not in body

    def test_a_revoked_or_unknown_token_or_an_inactive_group_gets_the_sites_card(
        self, built, owner
    ):
        _collection(owner, code="REV001", share_token=None)
        _collection(owner, code="OFF001", share_token=TOKEN, status=Collection.Status.INACTIVE)

        for token in ("never-issued", TOKEN):
            assert _body(f"/share/{token}") == _neutral(), token


class TestEscaping:
    def test_an_owners_markup_never_reaches_the_page_as_markup(self, built, owner):
        _collection(owner, headline='"><script>alert(1)</script>')

        body = _body("/stall/PUB001")

        assert "<script>alert" not in body
        assert "&quot;" in body

    def test_a_page_without_head_or_title_is_returned_as_it_was(self):
        preview = {"title": "T", "description": "d", "image": None}

        assert inject_preview("<p>x</p>", preview, "http://x/") == "<p>x</p>"
        assert inject_preview("<title>a</title>", preview, "http://x/") == "<title>a</title>"


class TestPlainDescription:
    @pytest.mark.parametrize(
        "markdown,expected",
        [
            ("see [the rules](https://x.test/r) now", "see the rules now"),
            ("a **bold** word", "a bold word"),
            ("an *italic* word", "an italic word"),
            ("# Title\ntext", "Title text"),
            ("- one\n* two\n+ three\n1. four", "one two three four"),
            ("| a | b |\n|---|---|", "a b"),
            ("line one\n\n\nline   two", "line one line two"),
            ("snake_case and _slant_", "snake_case and slant"),
            ("", ""),
            (None, ""),
        ],
    )
    def test_markup_goes_and_whitespace_collapses(self, markdown, expected):
        assert plain_description(markdown) == expected

    def test_a_long_text_is_cut_at_a_word_with_an_ellipsis(self):
        text = " ".join(["palabra"] * 60)

        out = plain_description(text)

        assert out.endswith("…")
        assert len(out) <= 201
        assert out[:-1].split(" ")[-1] == "palabra"

    def test_a_text_at_the_limit_is_kept_whole(self):
        assert plain_description("a" * 200) == "a" * 200


class TestQueryBudget:
    @pytest.mark.parametrize("path", ["/", "/me", "/login", "/things/THG001/request"])
    def test_neutral_routes_ask_the_database_nothing(self, built, django_assert_num_queries, path):
        with django_assert_num_queries(0):
            Client().get(path)

    def test_a_collection_costs_two_queries(self, built, owner, django_assert_max_num_queries):
        """One to see which kind's address it was asked at, one for the preview."""
        _collection(owner)

        with django_assert_max_num_queries(2):
            Client().get("/stall/PUB001")

    def test_the_donate_page_costs_the_one_query_of_the_kinds_address(
        self, built, owner, django_assert_max_num_queries
    ):
        _collection(owner, kind=Collection.Kind.LIBRARY)

        with django_assert_max_num_queries(1):
            Client().get("/library/PUB001/donate")

    def test_a_thing_costs_a_few(self, built, owner, django_assert_max_num_queries):
        _thing(owner, _collection(owner))

        with django_assert_max_num_queries(3):
            Client().get("/things/THG001")
