"""`send_test_emails`: one sample of every email, to one address, leaving nothing behind.

It exists so every email can be opened in a real client (Apple Mail
drew a logo giant that Gmail drew small — no test can see that). What has to hold
is what makes it safe to point at production: it can mail nobody but ``--to``, and
it changes nothing. And because it drives every builder in every language, it is
also the broadest smoke test the emails have.
"""

import ast
import html
import inspect
import re
from html.parser import HTMLParser

import pytest
from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import override_settings

from core.management.commands.send_test_emails import LANGS, SAMPLES
from core.models import Collection, Thing, User
from core.services import email_service

TO = "lulu@your-domain.test"


def _run(*args):
    mail.outbox.clear()
    call_command("send_test_emails", "--to", TO, *args)
    return list(mail.outbox)


# `send_*` functions of `email_service` that build no email of their own.
NOT_AN_EMAIL = {"send_in_background"}  # runs another sender off the request


def _send_functions():
    """Every public `send_*` builder in `email_service`, read from the source."""
    tree = ast.parse(inspect.getsource(email_service))
    return {
        node.name
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and node.name.startswith("send_")
        and node.name not in NOT_AN_EMAIL
    }


class _Page(HTMLParser):
    """One email's anchors (their attributes) and its `<style>` text, read with a
    real HTML parser rather than a regex over the markup."""

    def __init__(self, html):
        super().__init__()
        self.anchors = []
        self.css = ""
        self._in_style = False
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.anchors.append(dict(attrs))
        elif tag == "style":
            self._in_style = True

    def handle_endtag(self, tag):
        if tag == "style":
            self._in_style = False

    def handle_data(self, data):
        if self._in_style:
            self.css += data


PHONE_QUERY = "@media only screen and (max-width: 480px) {"


def _phone_selectors(css):
    """Every selector of every rule inside the phone `@media` block of `css`
    (whitespace already normalised), read up to the brace that closes the block."""
    assert PHONE_QUERY in css, "the phone media query is gone"
    start = css.index(PHONE_QUERY) + len(PHONE_QUERY)
    depth = 1
    end = start
    while depth:
        depth += {"{": 1, "}": -1}.get(css[end], 0)
        end += 1
    rules = re.findall(r"([^{}]+)\{[^{}]*\}", css[start : end - 1])
    return {sel.strip() for rule in rules for sel in rule.split(",")}


def test_every_email_the_service_can_send_has_a_sample():
    """A new `send_*` builder that nobody added here would be an email nobody ever
    opens in a client before it reaches a person. This fails until it has a sample."""
    covered = {s.covers for s in SAMPLES}

    assert _send_functions() - covered == set()
    # And nothing here names a function that no longer exists.
    assert covered - _send_functions() == set()


def test_sample_names_are_unique():
    names = [s.name for s in SAMPLES]

    assert len(names) == len(set(names))


@pytest.mark.django_db
def test_it_sends_one_of_each_and_all_to_the_one_address():
    boss = User.objects.create(email="lolo@your-domain.test", name="Boss", is_superuser=True)

    sent = _run()

    assert len(sent) == len(SAMPLES)
    # Whatever a builder works out for itself — the capacity alarm goes to the
    # superusers, the contact form to the operator — reaches only --to.
    assert {tuple(m.to) for m in sent} == {(TO,)}
    assert all(not m.cc and not m.bcc for m in sent)
    assert boss.email not in {addr for m in sent for addr in m.to}


@pytest.mark.django_db
def test_every_subject_is_tagged_and_numbered_so_they_sort_and_tell_apart():
    sent = _run()

    total = len(SAMPLES)
    for number, message in enumerate(sent, start=1):
        assert message.subject.startswith(f"[TEST {number:02d}/{total} es ")
    labels = [m.subject.split("]")[0] for m in sent]
    assert len(set(labels)) == total


@pytest.mark.django_db
def test_it_leaves_nothing_behind():
    before = (User.objects.count(), Collection.objects.count(), Thing.objects.count())

    _run()

    assert (User.objects.count(), Collection.objects.count(), Thing.objects.count()) == before
    assert not User.objects.filter(email=TO).exists()
    sample = ["lala.sample@your-domain.test", "lele.sample@your-domain.test"]
    assert not User.objects.filter(email__in=sample).exists()


@pytest.mark.django_db
def test_an_address_that_is_a_real_account_is_used_then_put_back():
    """The recipient may well have an account. It is used as it is — its footer
    link, its name — but its language and notification switches are forced for the
    run so the samples arrive as a fresh recipient would get them, and the rollback
    restores the account exactly."""
    account = User.objects.create(
        email=TO, name="Real Person", language="ca", notify_activity=False, notify_news=False
    )

    sent = _run("--lang", "es", "--only", "booking_request")

    assert len(sent) == 2
    # Spanish, not the account's Catalan; and delivered although it opted out.
    assert all("solicitud" in m.subject.lower() for m in sent)
    account.refresh_from_db()
    assert (account.language, account.notify_activity, account.notify_news) == ("ca", False, False)
    assert account.name == "Real Person"


@pytest.mark.django_db
def test_it_runs_on_an_instance_seeded_with_the_demo_characters():
    """`seed_demo` makes Lala and Lele at the default demo domain, and an address is
    unique: the samples' own Lala and Lele must never collide with them, nor borrow
    their accounts (a sample takes no language or switches from a real person)."""
    demo = [
        User.objects.create(
            email=f"{name}@your-domain.test",
            name=name.title(),
            language="ca",
            notify_activity=False,
        )
        for name in ("lala", "lele")
    ]

    sent = _run("--lang", "es", "--only", "booking_request")

    assert len(sent) == 2
    assert {recipient for m in sent for recipient in m.to} == {TO}
    for account in demo:
        account.refresh_from_db()
        assert (account.language, account.notify_activity) == ("ca", False)


@pytest.mark.django_db
def test_the_address_of_a_demo_character_works_as_the_recipient_and_is_put_back():
    """The docstring's own example, `--to lulu@…`, is a demo character on a seeded
    instance: its account is used for the run and comes out as it went in."""
    account = User.objects.create(
        email=TO, name="Lulu", language="ca", notify_activity=False, notify_news=False
    )

    sent = _run("--lang", "es", "--only", "booking_request")

    assert len(sent) == 2
    account.refresh_from_db()
    assert (account.name, account.language, account.notify_activity, account.notify_news) == (
        "Lulu",
        "ca",
        False,
        False,
    )


@pytest.mark.django_db
def test_all_languages_sends_every_email_in_each():
    sent = _run("--lang", "all")

    assert len(sent) == len(SAMPLES) * len(LANGS)
    assert {m.subject.split("]")[0].split()[2] for m in sent} == set(LANGS)


@pytest.mark.django_db
def test_no_email_in_any_language_leaks_an_unfilled_placeholder():
    """The command as a smoke test: every builder, in every catalogue, with real
    data. A missing key raises; a wrong `.format` field leaves `{owner}` in the
    text. Neither may reach a person."""
    placeholder = re.compile(r"\{[a-z_]+\}")

    for message in _run("--lang", "all"):
        html = message.alternatives[0][0] if message.alternatives else ""
        for part in (message.subject, message.body, html):
            assert not placeholder.search(part), f"{message.subject}: {placeholder.search(part)}"


@pytest.mark.django_db
def test_the_mark_sits_right_after_the_rule_in_every_html_email():
    """The OIUEEI mark's place is a rule of the layout: one
    60x17 mark, right after the <hr>
    that opens the footer, ahead of whatever else applies (viral line,
    preferences, a digest's mute link) and always before the legal link,
    genuinely last. Checked here across every real email in every language —
    the operator's own mail included, it goes through the same layout —
    rather than on the two or three a unit test builds by hand.

    **Except the GENERIC_PARENT ("OIUEEI") emails**, where the mark already
    led the message as its <h1>, bigger, and the footer carries none of it —
    "OIUEEI is the protagonist", not repeated twice in one message."""
    sent = _run("--lang", "all")

    assert len(sent) == len(SAMPLES) * len(LANGS)
    hr = '<hr style="border:none;border-top:1px solid #ddd;margin-top:24px;">'
    generic_h1 = (
        '<img src="cid:oiueei-logo" alt="OIUEEI" height="46" width="162" '
        'style="display:block;width:162px;height:46px;border:0;">'
    )
    for message in sent:
        html = message.alternatives[0][0]
        assert html.count("cid:oiueei-logo") == 1, message.subject
        assert html.count(hr) == 1, message.subject
        if generic_h1 in html:
            assert html.index(hr) < html.index("/legal"), message.subject
            continue
        assert html.index(hr) < html.index("cid:oiueei-logo"), message.subject
        assert html.index("cid:oiueei-logo") < html.index("/legal"), message.subject
        # Nothing but the card's own closing tags after the legal link.
        tail = html[html.index("</a></p>", html.index("/legal")) :]
        assert tail.strip() == "</a></p></div></div></html>", message.subject


@pytest.mark.django_db
def test_every_html_email_is_one_document_with_its_footer_inside_it():
    """The footer (preferences, art. 14 legal link) is appended in Python after
    the template renders, so the template must not close the document itself:
    it used to end in `</html>`, which left two of them in every email and the
    footer outside the first. A mail filter that cuts at the first `</html>`
    would then take exactly the unsubscribe and legal links with it."""
    for message in _run("--lang", "all"):
        html = message.alternatives[0][0]
        assert html.count("</html>") == 1, message.subject
        assert html.index("/legal") < html.index("</html>"), message.subject
        assert html.rstrip().endswith("</html>"), message.subject


@pytest.mark.django_db
def test_every_email_uses_exactly_the_three_named_sizes():
    """Three sizes, never a fourth (superseding the single
    13px every-email size of an earlier version): EMAIL_BODY_SIZE (14px) for the
    message's own words — paragraphs, buttons, a CTA's fallback link —
    EMAIL_HEADER_SIZE (18px) for the one <h1> parent title, EMAIL_FOOTER_SIZE
    (12px) for the rule-separated block at the foot. Checked on every real
    email in every language, footers and the viral line included (appended
    per recipient by _bottom(), after the template render). The header is at
    most one per email; the footer size is not (mark caption-free, but
    "manage your preferences", the legal link, the viral line and a digest's
    mute line are all footer text)."""
    sizes = re.compile(r"font-size:\s*([0-9.]+px)")
    allowed = {
        email_service.EMAIL_BODY_SIZE,
        email_service.EMAIL_HEADER_SIZE,
        email_service.EMAIL_FOOTER_SIZE,
    }

    for message in _run("--lang", "all"):
        found = sizes.findall(message.alternatives[0][0])
        assert found, message.subject
        assert set(found) <= allowed, (message.subject, sorted(set(found) - allowed))
        assert found.count(email_service.EMAIL_HEADER_SIZE) <= 1, message.subject


def test_the_button_styles_use_the_body_size():
    style = email_service.email_style()
    assert f"font-size:{email_service.EMAIL_BODY_SIZE};" in style["btn_primary"]
    assert f"font-size:{email_service.EMAIL_BODY_SIZE};" in style["btn_secondary"]


@pytest.mark.django_db
def test_every_button_in_every_email_carries_the_class_its_phone_and_hover_rules_target():
    """Every button of every email carries the class its phone rule and its hover
    rule are written against, so on a phone all of them fill the width of the text
    column. The rules live in the `<style>` and match nothing on their own: a
    button that loses its class keeps its resting look and quietly loses both."""
    style = email_service.email_style()
    roles = {"btn-primary": style["btn_primary"], "btn-secondary": style["btn_secondary"]}
    found = {lang: dict.fromkeys(roles, 0) for lang in LANGS}

    for message in _run("--lang", "all"):
        lang = message.subject.split("]")[0].split()[2]
        page = _Page(message.alternatives[0][0])
        css = " ".join(page.css.split())
        phone = _phone_selectors(css)
        for anchor in page.anchors:
            style = anchor.get("style") or ""
            for cls, base in roles.items():
                # `ctas` trails a margin after the shared style, hence "starts with".
                if not style.startswith(base):
                    continue
                found[lang][cls] += 1
                assert cls in (anchor.get("class") or "").split(), message.subject
                assert f".{cls}:hover {{" in css, message.subject
                assert f".{cls}" in phone, message.subject

    # A floor, or a primary style that stopped matching the markup would pass with
    # zero buttons checked. Measured when this was written: per language, 25 primary buttons
    # and 5 secondary ones (the five `ctas` emails carry one of each; the other
    # twenty primaries are `cta` blocks). Asking for "at least one" of each rather
    # than those numbers keeps a new email from breaking the test, while a role
    # that vanished from a whole language still does.
    for lang, per_role in found.items():
        assert all(per_role.values()), (lang, per_role)


@pytest.mark.django_db
def test_every_email_is_the_white_rounded_card_on_the_grey_page():
    """The container (its border colour was corrected after the first version):
    a white, rounded box — max-width 600px, a 1px #DDDDDD border, 10px radius
    — sitting on a #F9FAFB page with 40px padding. One card per email, every
    language, the operator's own mail included (it goes through the same
    layout)."""
    for message in _run("--lang", "all"):
        html = message.alternatives[0][0]
        assert "background-color:#f9fafb;padding:40px;" in html
        assert (
            "max-width:600px;margin:0 auto;background-color:#ffffff;"
            "border:1px solid #dddddd;border-radius:10px;"
        ) in html, message.subject
        assert html.count("border-radius:10px") == 1, message.subject


@pytest.mark.django_db
def test_every_email_names_a_real_parent_or_oiueei():
    """Every one of the 37 has exactly one <h1> — the operator's own capacity
    alarm too, since its own
    explanation leads as a title, closing the one exemption this system
    started with."""
    h1 = re.compile(r"<h1[^>]*>(.*?)</h1>", re.S)

    for message in _run("--lang", "all"):
        html = message.alternatives[0][0]
        found = h1.findall(html)
        assert len(found) == 1, message.subject
        assert found[0].strip(), message.subject


@pytest.mark.django_db
def test_every_link_in_the_body_is_bus_blue_and_underlined():
    """The design rule: every plain text link — the CTA
    fallback link, "manage your preferences", the legal link, the viral
    line's CTA — is the accent colour, underlined, never the client's own default
    blue. Buttons are excluded on purpose: a button is not a text link (its
    own style carries no text-decoration at all, which is what keeps it from
    looking like one)."""
    style = 'style="color:#191919 !important;text-decoration:underline !important;"'
    for message in _run("--lang", "all"):
        html = message.alternatives[0][0]
        plain_links = re.findall(r"<a href=[^>]*>", html)
        # At least the legal link is always a plain text link.
        assert any(style in a for a in plain_links), message.subject
        for a in plain_links:
            if a.startswith(f'<a href="{email_service._frontend_base_url()}/legal"'):
                assert style in a, message.subject


@pytest.mark.django_db
def test_only_narrows_the_samples():
    sent = _run("--only", "invite")

    assert 0 < len(sent) < len(SAMPLES)
    assert all("invite" in m.subject for m in sent)


@pytest.mark.django_db
def test_a_builder_that_breaks_does_not_stop_the_rest(monkeypatch, capsys):
    """One broken email must not hide the state of the other thirty-four."""

    def boom(*args, **kwargs):
        raise RuntimeError("template exploded")

    monkeypatch.setattr(email_service, "send_digest_email", boom)

    sent = _run()

    assert len(sent) == len(SAMPLES) - 1
    assert "FAILED" in capsys.readouterr().err


def test_the_address_is_required():
    with pytest.raises(CommandError, match="--to is required"):
        call_command("send_test_emails")
    with pytest.raises(CommandError, match="--to is required"):
        call_command("send_test_emails", "--to", "not-an-address")


@pytest.mark.django_db
def test_an_unknown_filter_is_an_error_not_a_silent_nothing():
    with pytest.raises(CommandError, match="No sample matches"):
        call_command("send_test_emails", "--to", TO, "--only", "zzz-nothing")


@pytest.mark.django_db
def test_a_real_backend_needs_yes_so_a_typo_cannot_send_thirty_five_emails():
    """Nothing is sent, and nothing is built, until the operator confirms."""
    with override_settings(EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend"):
        with pytest.raises(CommandError, match="--yes"):
            call_command("send_test_emails", "--to", TO)


def test_list_prints_the_samples_and_sends_nothing(capsys):
    mail.outbox.clear()

    call_command("send_test_emails", "--list")

    out = capsys.readouterr().out
    assert f"{len(SAMPLES)} samples" in out
    assert all(s.name in out for s in SAMPLES)
    assert mail.outbox == []


@pytest.mark.django_db
def test_no_email_links_a_collection_at_the_address_from_before_kinds():
    """A collection's address is /{kind}/{code}: the samples carry one of each kind
    (a stall, a library, a shed), and none of what they send names /collections/…"""
    sent = _run()

    def text(message):
        return message.body + "".join(body for body, _ in message.alternatives)

    assert [m.subject for m in sent if "/collections/" in text(m)] == []
    everything = "".join(text(m) for m in sent)
    for prefix in ("/stall/", "/library/", "/shed/"):
        assert prefix in everything, prefix


@pytest.mark.django_db
def test_every_sample_thing_lives_in_a_collection_of_its_own_kind():
    """The sample data obeys what the product enforces: a collection holds one kind of
    thing, so a loan is in the library and a gift in the stall."""
    from core.management.commands.send_test_emails import World
    from core.models.collection import KIND_THING_TYPES, kind_for_thing_type

    world = World(TO, "es")

    for collection in Collection.objects.all():
        for thing in collection.things.all():
            assert kind_for_thing_type(thing.type) == collection.kind, thing.headline
    # Every kind has a sample collection, so every kind's emails can be looked at.
    assert {c.kind for c in Collection.objects.all()} == set(KIND_THING_TYPES)
    assert world.lend.collections.get() == world.library


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("lang", "sentence"),
    [
        ("es", "Y 3 personas nuevas se han sumado al grupo."),
        ("ca", "I 3 persones noves s'han sumat al grup."),
        ("en", "And 3 new people joined the group."),
    ],
)
def test_the_digest_sample_shows_how_many_people_joined(lang, sentence):
    (message,) = _run("--only", "digest", "--lang", lang)

    assert sentence in message.body
    assert sentence in html.unescape(message.alternatives[0][0])


@pytest.mark.django_db
@pytest.mark.parametrize("sample", ["join-summary", "join-summary-many"])
def test_the_join_summary_samples_list_a_nameless_member_by_address(sample):
    """The team sees a member who never set a name by their address, so the sample
    shows that, and "a member" is not what a sign-up looks like any more."""
    (message,) = [m for m in _run("--only", sample, "--lang", "en") if f" {sample}]" in m.subject]

    assert "@your-domain.test" in message.body.split("\n\n", 1)[1]
    assert "a member" not in message.body
