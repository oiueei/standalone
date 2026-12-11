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


def broken(lang):
    raise RuntimeError("the deployment's code failed")


def not_a_dict(lang):
    return ["/welcome"]


not_callable = "pages"


def not_pages(lang):
    return {"/welcome": "Welcome"}
