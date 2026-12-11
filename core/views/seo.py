"""``/robots.txt`` and ``/sitemap.xml``: what the product tells search engines.

Plain Django views, mounted by ``config/urls.py`` **after** the deployment's own
routes (``DEPLOYMENT_URLCONFS``), so a deployment that serves either file itself is
the one answered, and before the SPA catch-all, which used to answer both with the
app and a 200.

``robots.txt`` lets every crawler in — search engines and AI crawlers alike — except
into the API and the admin. ``sitemap.xml`` lists the front door, ``/legal``, every
group that counts as listed (``Collection.is_search_listed``) at the address its
pages name as canonical, and its things a visitor with no account can see, and the
deployment's own pages (``DEPLOYMENT_PAGES``).

Addresses are absolute and built from the request, as the link previews' canonical
is, so the sitemap and the pages it lists always name the same host.
"""

from django.db.models import Prefetch
from django.http import HttpResponse
from django.urls import reverse
from django.utils.html import escape

from core.models import Collection, Thing
from core.services.link_preview import deployment_pages


def robots_txt(request):
    """Everyone may crawl the app; nobody the API or the admin."""
    lines = [
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        f"Disallow: {reverse('admin:index')}",
        "",
        f"Sitemap: {request.build_absolute_uri('/sitemap.xml')}",
        "",
    ]
    return HttpResponse("\n".join(lines), content_type="text/plain; charset=utf-8")


def sitemap_paths():
    """The paths the sitemap lists, in order: the front door, ``/legal``, the
    deployment's own pages, then the groups. Three queries whatever the number of
    groups: the listed groups, their names and their visible things."""
    paths = ["/", "/legal"]
    paths += [path for path in deployment_pages() if path not in paths]
    listed = (
        Collection.objects.filter(Collection.search_listed_filter())
        .order_by("created", "code")
        .prefetch_related(
            "slugs",
            Prefetch(
                "things",
                queryset=Thing.objects.exclude(status=Thing.Status.INACTIVE).order_by("code"),
                to_attr="visible_things",
            ),
        )
    )
    for collection in listed:
        address = collection.public_path()
        paths.append(address)
        paths += [f"{address}/things/{thing.code}" for thing in collection.visible_things]
    return paths


def sitemap_xml(request):
    """The sitemap protocol's ``<urlset>``, one ``<loc>`` per page, escaped."""
    entries = "".join(
        f"<url><loc>{escape(request.build_absolute_uri(path))}</loc></url>"
        for path in sitemap_paths()
    )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{entries}</urlset>\n'
    )
    return HttpResponse(body, content_type="application/xml; charset=utf-8")
