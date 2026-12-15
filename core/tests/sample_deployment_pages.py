"""Sample ``DEPLOYMENT_PAGES`` functions, named by ``integration/test_deployment_pages.py``.
Not a test module: the input to one, like ``sample_viral_provider``."""

calls = []


def pages(lang):
    calls.append(lang)
    return {
        "/welcome": {
            "title": {"es": "Bienvenida", "en": "Welcome"}[lang] + " · OIUEEI",
            "description": "What this place is",
            "body_html": "<main><h1>Welcome</h1><p>Our own words.</p></main>",
            "json_ld": {"@type": "WebPage", "name": "Welcome </script><b>"},
        },
        "/faq/": {"title": "FAQ", "description": "", "body_html": ""},
    }


VERSIONS = {
    "x-default": "/welcome",
    "es": "/es/welcome",
    "ca": "/ca/welcome",
    "en": "/en/welcome/",
}


def multilingual(lang):
    """A page in three languages and a default one, each naming the four."""
    calls.append(lang)
    return {
        path: {"title": path, "lang": page_lang, "alternates": VERSIONS}
        for path, page_lang in (
            ("/welcome", None),
            ("/es/welcome", "es"),
            ("/ca/welcome", "ca"),
            ("/en/welcome", "en"),
        )
    }


def with_root(lang):
    """A deployment whose front page is its own too."""
    return {
        "/": {
            "title": "Front page",
            "description": "What this place is",
            "body_html": "<main><h1>Front page</h1></main>",
        }
    }


def only_others(lang):
    """Pages that leave themselves out of their own ``alternates``."""
    return {
        "/bienvenida": {"title": "a", "lang": "es", "alternates": {"ca": "/ca/x"}},
        "/own-lang-taken": {"title": "b", "lang": "ca", "alternates": {"ca": "/ca/x"}},
        "/all-taken": {
            "title": "c",
            "lang": "ca",
            "alternates": {"ca": "/ca/x", "x-default": "/x"},
        },
    }


def bad_values(lang):
    return {
        "/welcome": {
            "title": "Welcome",
            "lang": "fr",
            "alternates": {
                "es": "//evil.example/x",
                "ca": "/\\evil.example",
                "en": "https://evil.example/",
                "de": "/de/welcome",
                "x-default": '/ok"><script>x</script>',
            },
        },
        "/list": {"title": "List", "alternates": ["/es"]},
    }


def broken(lang):
    raise RuntimeError("the deployment's code failed")


def not_a_dict(lang):
    return ["/welcome"]


not_callable = "pages"


def not_pages(lang):
    return {"/welcome": "Welcome"}


def with_image_and_canonical(lang):
    """Pages that name a card image and, one of them, another address as canonical."""
    return {
        "/welcome": {
            "title": "Welcome",
            "image": {
                "url": "/static/share.png",
                "width": 1200,
                "height": 630,
                "alt": 'A "street" of things',
            },
        },
        "/elsewhere": {
            "title": "Elsewhere",
            "image": {"url": "https://cdn.your-domain.test/x.png"},
            "canonical": "/welcome",
        },
        "/own": {"title": "Own", "canonical": "/own"},
        "/foreign": {"title": "Foreign", "canonical": "https://other.test/x"},
        "/bad-image": {"title": "Bad", "image": {"url": "javascript:alert(1)", "width": 5}},
        "/bad-sizes": {
            "title": "Sizes",
            "image": {"url": "/static/a.png", "width": 0, "height": "tall", "alt": "  "},
        },
    }


def legal_too(lang):
    """A deployment that writes the head of ``/legal`` itself."""
    return {"/legal": {"title": "Our legal", "whole_title_unused": True}}
