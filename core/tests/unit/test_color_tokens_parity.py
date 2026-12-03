"""The server's HDS colour table is exactly the browser's.

`Theeeme.clean` judges a palette with `core/services/color_tokens.py`; the pages
paint and pick link colours with `frontend/src/utils/colorTokens.js`, which
`paletteContrast.test.js` holds to the HDS package. Reading the JS file as text
closes the chain: a token added, dropped or retouched on one side only turns
this red, so the admin never judges a palette with colours the page does not use.
"""

import re
from pathlib import Path

from core.services.color_tokens import COLOR_TOKENS

JS_TABLE = Path(__file__).resolve().parents[3] / "frontend" / "src" / "utils" / "colorTokens.js"
PAIR = re.compile(r"^\s*'?([a-z0-9-]+)'?:\s*'(#[0-9a-fA-F]{6})',?\s*$", re.MULTILINE)


def _browser_table():
    return {name: hex_.lower() for name, hex_ in PAIR.findall(JS_TABLE.read_text())}


def test_the_browser_table_is_read_at_all():
    # Against an empty sweep: a pattern that stopped matching would compare {} to {}.
    assert len(_browser_table()) > 50


def test_the_server_table_is_exactly_the_browsers():
    assert COLOR_TOKENS == _browser_table()
