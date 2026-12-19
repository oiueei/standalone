"""The brand typeface, asked for from the ``<head>`` instead of from the stylesheet.

The ``@font-face`` of Curiosa sits in the compiled CSS, so the browser only learns
that it needs the file once that CSS has arrived and something on the page uses it;
until then the text is painted in the fallback and changes letter when the font lands.
A ``<link rel="preload">`` in the ``<head>`` starts the download with the HTML.

The font is **not in the repository** (its licence forbids redistributing it; the
folder is in ``.gitignore`` and each deployment puts its own), so the link cannot be
written into ``index.html``: a self-hoster without the file would get a 404 on every
visit. It is added here only when the build holds the file, and the HTML is
otherwise byte for byte what it was.

The address is the one the compiled stylesheet asks for: the file's path under the
static root, through the same storage that rewrote the stylesheet. With a hashed
storage (production) that is the hashed name, so the preload and the ``@font-face``
name the same URL and the browser downloads it once.

Whether the file exists is looked up once per process and per build folder, not on
every visit: a font added to a running server is seen at its next start, which is
when a new build arrives anyway.
"""

from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.contrib.staticfiles.storage import staticfiles_storage

FONT_NAME = "fonts/curiosa/Curiosa-Variable.woff2"


@lru_cache(maxsize=8)
def _preload_tag(dist):
    """The ``<link>`` for the font in the build at ``dist``, or ``""`` when it has none."""
    if not (Path(dist) / FONT_NAME).is_file():
        return ""
    try:
        href = staticfiles_storage.url(FONT_NAME)
    except ValueError:
        # A hashed storage that does not know the file: the stylesheet cannot name it
        # either, so there is nothing for the preload to match.
        return ""
    return f'<link rel="preload" href="{href}" as="font" type="font/woff2" crossorigin>'


def inject_brand_font_preload(html):
    """``html`` with the font's preload before ``</head>``, if the build has the font."""
    tag = _preload_tag(str(Path(settings.BASE_DIR) / "frontend" / "dist"))
    if not tag or "</head>" not in html:
        return html
    return html.replace("</head>", tag + "</head>", 1)
