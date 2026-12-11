"""A sample deployment that serves its own ``robots.txt`` and ``sitemap.xml``,
mounted by ``integration/test_seo_files.py`` to prove a deployment's win over the
product's. Not a test module: the input to one, like ``sample_deployment_urls``."""

from django.http import HttpResponse
from django.urls import path

urlpatterns = [
    path(
        "robots.txt", lambda request: HttpResponse("deployment robots", content_type="text/plain")
    ),
    path(
        "sitemap.xml", lambda request: HttpResponse("<deployment/>", content_type="application/xml")
    ),
]
