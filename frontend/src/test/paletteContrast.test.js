import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHook } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import useTheeeme from '../hooks/useTheeeme';
import useCollectionTheeeme from '../hooks/useCollectionTheeeme';
import { chipColors, linkColorToken } from '../utils/linkColor';
import COLOR_TOKENS from '../utils/colorTokens';

// jsdom can't run axe's colour-contrast rule (it needs real layout/paint), so we
// verify the curated theeeme palette here instead: for every theeeme, the text
// roles that sit on a coloured background must meet WCAG 2.1 AA (>= 4.5:1 for
// normal text).
//
// The 12 palettes mirror the backend seed (core/migrations/0036, as amended by
// 0081 color_02 -> -medium-light, 0112 Vaakuna color_05 -> black and 0185, the
// design's palette for ten of them and M&V renamed Tiili). Keep this list in
// lockstep with that seed.
const THEEEMES = [
  {
    name: 'Bussi',
    color_01: 'bus',
    color_02: 'fog-medium-light',
    color_03: 'suomenlinna',
    color_04: 'black',
    color_05: 'black',
    color_06: 'white',
  },
  {
    name: 'Engel',
    color_01: 'engel',
    color_02: 'bus-medium-light',
    color_03: 'copper',
    color_04: 'black',
    color_05: 'black',
    color_06: 'black',
  },
  {
    name: 'Hopea',
    color_01: 'silver',
    color_02: 'suomenlinna-medium-light',
    color_03: 'bus',
    color_04: 'black',
    color_05: 'white',
    color_06: 'black',
  },
  {
    name: 'Kesä',
    color_01: 'summer',
    color_02: 'metro-medium-light',
    color_03: 'tram',
    color_04: 'black',
    color_05: 'white',
    color_06: 'black',
  },
  {
    name: 'Kupari',
    color_01: 'copper',
    color_02: 'brick-medium-light',
    color_03: 'engel',
    color_04: 'black',
    color_05: 'black',
    color_06: 'black',
  },
  {
    name: 'Kulta',
    color_01: 'gold',
    color_02: 'coat-of-arms-medium-light',
    color_03: 'metro',
    color_04: 'black',
    color_05: 'black',
    color_06: 'black',
  },
  {
    name: 'Metro',
    color_01: 'metro',
    color_02: 'silver-medium-light',
    color_03: 'gold',
    color_04: 'black',
    color_05: 'black',
    color_06: 'black',
  },
  {
    name: 'Sumu',
    color_01: 'fog',
    color_02: 'summer-medium-light',
    color_03: 'metro',
    color_04: 'black',
    color_05: 'black',
    color_06: 'black',
  },
  {
    name: 'Spåra',
    color_01: 'tram',
    color_02: 'engel-medium-light',
    color_03: 'summer',
    color_04: 'black',
    color_05: 'black',
    color_06: 'white',
  },
  {
    name: 'Suomenlinna',
    color_01: 'suomenlinna',
    color_02: 'copper-medium-light',
    color_03: 'coat-of-arms',
    color_04: 'black',
    color_05: 'white',
    color_06: 'black',
  },
  {
    name: 'Vaakuna',
    color_01: 'coat-of-arms',
    color_02: 'tram-medium-light',
    color_03: 'silver',
    color_04: 'black',
    color_05: 'black',
    color_06: 'white',
  },
  {
    name: 'Tiili',
    color_01: 'brick',
    color_02: 'gold-medium-light',
    color_03: 'black',
    color_04: 'black',
    color_05: 'white',
    color_06: 'white',
  },
];

// The role pairings that render text on a coloured surface (frontend/CLAUDE.md
// "Theeeme Color Roles"): body text, primary-button label, koros/hero text.
const PAIRINGS = [
  { role: 'body text (color_04 on color_02)', fg: 'color_04', bg: 'color_02' },
  { role: 'primary button (color_06 on color_01)', fg: 'color_06', bg: 'color_01' },
  { role: 'koros/hero text (color_05 on color_03)', fg: 'color_05', bg: 'color_03' },
];

const AA_NORMAL = 4.5;

// What `useTheeeme` answers when a collection's page has declared this palette.
const withPalette = (theeeme) =>
  renderHook(() => {
    useCollectionTheeeme(theeeme);
    return useTheeeme();
  });

// Resolve HDS colour tokens to hex from the design-tokens package — the single
// source of truth for the values behind names like "bus" or "fog-medium-light".
function loadTokenHexMap() {
  const css = readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../node_modules/hds-design-tokens/lib/color/all.css'
    ),
    'utf8'
  );
  const map = { black: '#000000', white: '#ffffff' };
  for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})/g)) {
    map[m[1]] = m[2];
  }
  return map;
}

function relativeLuminance(hex) {
  const h = hex.replace('#', '');
  const chan = (i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(0) + 0.7152 * chan(2) + 0.0722 * chan(4);
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('theeeme palette WCAG AA contrast', () => {
  const tokens = loadTokenHexMap();

  test('all curated theeeme role tokens resolve to a hex value', () => {
    for (const theeeme of THEEEMES) {
      for (const key of ['color_01', 'color_02', 'color_03', 'color_04', 'color_05', 'color_06']) {
        expect(tokens[theeeme[key]], `${theeeme.name} ${key}=${theeeme[key]}`).toMatch(
          /^#[0-9a-fA-F]{6}$/
        );
      }
    }
  });

  test.each(THEEEMES)('$name meets AA for every text-on-colour role', (theeeme) => {
    for (const { role, fg, bg } of PAIRINGS) {
      const ratio = contrastRatio(tokens[theeeme[fg]], tokens[theeeme[bg]]);
      expect(ratio, `${theeeme.name} — ${role}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        AA_NORMAL
      );
    }
  });
});

// ── Keyboard focus ─────────────────────────────────────────────────────
// Two separate promises, so two separate suites.
//
// The first is that focus never RECOLOURS a button. HDS's variant classes
// declare `--background-color-focus` themselves (`primary` → `--color-bus`,
// `secondary` → transparent) and those beat the resting colour we pass, so a
// suomenlinna theeeme used to turn its pink button blue under black text —
// 1.75:1, and only while the keyboard was on it, which is the one moment it had
// to be readable. `useTheeeme` now pins the `*-focus` tokens to the resting
// ones; this asserts that, rather than the CSS, because the hook is where a
// future edit would drop them.
//
// The second is that the ring itself stays visible. It is read OUT of the
// source — the outline colour from App.css, the HDS-button one from
// useTheeeme.js — so replacing the two-tone ring with any single colour turns
// this red instead of leaving a test that merely restates a constant.

const AA_NON_TEXT = 3; // WCAG 1.4.11

// Every colour a theeeme can put directly under the ring.
const RING_SURFACES = [
  { role: 'primary button fill', token: (t) => t.color_01 },
  { role: 'secondary button fill', token: () => 'white' },
  { role: 'hero', token: (t) => t.color_03 },
  { role: 'page background', token: (t) => t.color_02 },
];

// `var(--color-foo)` → `foo`, so a hex can be looked up for it.
function tokenNameFrom(cssValue, what) {
  const m = /var\(--color-([a-z0-9-]+)\)/.exec(cssValue);
  if (!m) throw new Error(`${what} is not a --color-* token: ${cssValue}`);
  return m[1];
}

function ringBands() {
  const css = readFileSync('src/App.css', 'utf8');
  const block = /:focus-visible\s*\{([^}]*)\}/.exec(css);
  if (!block) throw new Error('no bare :focus-visible rule in App.css');
  const outline = /outline:\s*\d+px\s+solid\s+([^;]+);/.exec(block[1]);
  const shadow = /box-shadow:\s*0 0 0 \d+px\s+([^;]+);/.exec(block[1]);
  if (!outline || !shadow) {
    throw new Error('the :focus-visible ring lost one of its two bands');
  }
  const hook = readFileSync('src/hooks/useTheeeme.js', 'utf8');
  const hdsOutline = /const focusOutline = '([^']+)';/.exec(hook);
  if (!hdsOutline) throw new Error('useTheeeme no longer names an HDS focus outline');
  return {
    outer: tokenNameFrom(outline[1].trim(), 'the outer band'),
    inner: tokenNameFrom(shadow[1].trim(), 'the inner band'),
    hdsOuter: tokenNameFrom(hdsOutline[1], "the HDS buttons' outline"),
  };
}

// ── The alpha warning on the front door ────────────────────────────────
// `.login-alpha` paints a red on whatever `color_02` the visitor's last
// session left in localStorage, so the one sentence /login owes a newcomer has
// to be legible on all twelve palettes. At Body M it is NORMAL text (16px),
// which owes 4.5:1 — plain `brick` reaches only 3.94:1 on bus-medium-light,
// which is why the rule uses `brick-dark`.
//
// The size, the weight and the colour are read out of App.css and judged
// together rather than restated here, because they only make sense together:
// a bigger, bolder rule may use a weaker colour (WCAG large text, 3:1) and a
// smaller one may not. Change any one of them and this suite re-judges the
// set.

const AA_LARGE = 3; // WCAG 1.4.3 — >= 18.66px bold or >= 24px

// The font-size tokens this rule may use, in px, so "is it large text?" is a
// question about the actual value rather than about the token's name.
const FONTSIZE_PX = { 'body-m': 16, 'body-l': 18, 'body-xl': 20, 'heading-s': 20 };

function loginAlphaRule() {
  const css = readFileSync('src/App.css', 'utf8');
  const block = /\.login-alpha\s*\{([^}]*)\}/.exec(css);
  if (!block) throw new Error('no .login-alpha rule in App.css');
  const colour = /color:\s*var\(--color-([a-z0-9-]+)\)/.exec(block[1]);
  const size = /font-size:\s*var\(--fontsize-([a-z0-9-]+)\)/.exec(block[1]);
  const weight = /font-weight:\s*(\d+)/.exec(block[1]);
  if (!colour || !size || !weight) {
    throw new Error('.login-alpha no longer states its colour, size and weight');
  }
  const px = FONTSIZE_PX[size[1]];
  if (!px) throw new Error(`unknown font size for .login-alpha: ${size[1]}`);
  return { colour: colour[1], px, weight: Number(weight[1]) };
}

describe('the /login alpha warning stays readable', () => {
  const tokens = loadTokenHexMap();
  const rule = loginAlphaRule();
  // WCAG 1.4.3's own definition of large text, applied to what the rule says.
  const isLarge = rule.px >= 24 || (rule.px >= 18.66 && rule.weight >= 700);
  const floor = isLarge ? AA_LARGE : AA_NORMAL;

  test.each(THEEEMES)('$name — the warning meets AA on the page background', (theeeme) => {
    const ratio = contrastRatio(tokens[rule.colour], tokens[theeeme.color_02]);
    expect(
      ratio,
      `${theeeme.name} — ${rule.colour} ${rule.px}px/${rule.weight} on ` +
        `${theeeme.color_02}: ${ratio.toFixed(2)}:1, owes ${floor}:1`
    ).toBeGreaterThanOrEqual(floor);
  });
});

// ── The lines of a table cell ──────────────────────────────────────────
// The request tables and "My groups" sit on HDS's white cell, whatever the
// theeeme, and their lines are Body S — normal text, owing 4.5:1. "Requested
// on …" and "No dates" were black-50 and black-40 there (3.9:1 and 2.8:1) until
// they were turned black. Every rule in App.css whose selector
// names a `.table-cell-line…` or `.table-cell-link…` class and sets a colour is
// read out and judged, so a grey added later is judged too.
function tableCellColours() {
  const css = readFileSync('src/App.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\.table-cell-(line|link)/.test(selector)) continue;
    const colour = /(?:^|[;\s])color:\s*([^;]+)/.exec(body);
    if (colour)
      found.push({ selector: selector.trim(), token: tokenNameFrom(colour[1], selector) });
  }
  return found;
}

describe('the lines of a table cell stay readable', () => {
  const tokens = loadTokenHexMap();
  const rules = tableCellColours();

  test('there are line classes to judge', () => {
    // Against the empty sweep: a selector that quietly stopped matching would
    // otherwise pass forever having judged nothing.
    expect(rules.length).toBeGreaterThan(0);
  });

  test.each(rules)('$selector meets AA on the white cell', ({ selector, token }) => {
    const ratio = contrastRatio(tokens[token], tokens.white);
    expect(
      ratio,
      `${selector}: ${token} on white is ${ratio.toFixed(2)}:1, owes ${AA_NORMAL}:1`
    ).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('keyboard focus ring', () => {
  const tokens = loadTokenHexMap();
  const bands = ringBands();

  test('HDS buttons get the same outer band as everything else', () => {
    expect(bands.hdsOuter).toBe(bands.outer);
  });

  test('the two bands are told apart from each other', () => {
    const ratio = contrastRatio(tokens[bands.inner], tokens[bands.outer]);
    expect(ratio, `${bands.inner} vs ${bands.outer}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      AA_NON_TEXT
    );
  });

  test.each(THEEEMES)('$name — one band stays visible on every surface', (theeeme) => {
    for (const { role, token } of RING_SURFACES) {
      const surface = tokens[token(theeeme)];
      const best = Math.max(
        contrastRatio(tokens[bands.inner], surface),
        contrastRatio(tokens[bands.outer], surface)
      );
      expect(
        best,
        `${theeeme.name} — ring on ${role} (${token(theeeme)}): best band ${best.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_NON_TEXT);
    }
  });
});

describe('focus never recolours a button', () => {
  // A real theeeme whose colours differ from what HDS forces on focus, so a
  // regression shows up as a wrong value rather than a coincidence.
  const SUOMENLINNA = THEEEMES.find((t) => t.name === 'Suomenlinna');

  test.each([
    ['primary', 'btnStyle'],
    ['secondary', 'btnSecondaryStyle'],
  ])('%s keeps its resting colours under focus', (_label, key) => {
    const { result } = withPalette(SUOMENLINNA);
    const style = result.current[key];
    expect(style['--background-color-focus']).toBe(style['--background-color']);
    expect(style['--border-color-focus']).toBe(style['--border-color']);
    expect(style['--color-focus']).toBe(style['--color']);
  });
});

// ── Links in the page's content ────────────────────────────────────────
// A text link takes `color_01` (the primary button's fill) where that reads at
// 4.5:1 on white (tables, cards) AND on the page background, else `color_04`.
// The oracle here is this file's own formula, not the helper's.
describe('the colour of a content link', () => {
  const tokens = loadTokenHexMap();

  test("the run-time token table is the package's", () => {
    expect(COLOR_TOKENS).toEqual(tokens);
  });

  test.each(THEEEMES)('$name — the link colour meets AA on white and on color_02', (theeeme) => {
    const token = linkColorToken(theeeme);
    expect([theeeme.color_01, theeeme.color_04]).toContain(token);
    for (const [surface, hex] of [
      ['white', tokens.white],
      [`color_02 (${theeeme.color_02})`, tokens[theeeme.color_02]],
    ]) {
      const ratio = contrastRatio(tokens[token], hex);
      expect(
        ratio,
        `${theeeme.name} — ${token} on ${surface}: ${ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_NORMAL);
    }
  });

  test.each(THEEEMES)('$name — color_01 is kept exactly when it reads on both', (theeeme) => {
    const reads = [tokens.white, tokens[theeeme.color_02]].every(
      (hex) => contrastRatio(tokens[theeeme.color_01], hex) >= AA_NORMAL
    );
    expect(linkColorToken(theeeme)).toBe(reads ? theeeme.color_01 : theeeme.color_04);
  });

  test('useTheeeme puts the colour on the root as --link-color', () => {
    const engel = THEEEMES.find((t) => t.name === 'Engel');
    withPalette(engel);
    expect(document.documentElement.style.getPropertyValue('--link-color')).toBe(
      `var(--color-${linkColorToken(engel)})`
    );
  });

  test('the rule reaches a link in a table and not a ButtonLink, the hero or the footer', () => {
    const css = readFileSync('src/App.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /(:where\([^{]*\))\s*\{[^}]*var\(--link-color/.exec(css);
    expect(rule, 'no rule paints content links with --link-color').not.toBeNull();
    const selector = rule[1];
    document.body.innerHTML = `
      <main>
        <div class="form-hero"><a id="hero" href="/x">hero</a></div>
        <table><tbody><tr><td><a id="cell" href="/x">thing</a></td></tr></tbody></table>
        <a id="button" class="hds-button hds-button--primary" href="/x">go</a>
      </main>
      <footer class="site-footer"><a id="foot" href="/x">legal</a></footer>`;
    const hit = (id) => document.getElementById(id).matches(selector);
    expect(hit('cell')).toBe(true);
    expect(hit('button')).toBe(false);
    expect(hit('hero')).toBe(false);
    expect(hit('foot')).toBe(false);
    document.body.innerHTML = '';
  });
});

// ── The header of a table ──────────────────────────────────────────────
// HDS paints a table header's text white (its dark theme) behind whatever fill
// the page gives it. The pages fill it with `color_03` and now write the hero's
// text colour (`color_05`, already judged on `color_03` above) over it.
describe('the header of a table reads on the hero colour', () => {
  const tokens = loadTokenHexMap();
  const withTheme = (theeeme) => withPalette(theeeme).result.current.tableTheme;

  test.each(THEEEMES)('$name — header text is color_05 on color_03, and meets AA', (theeeme) => {
    const theme = withTheme(theeeme);
    expect(theme['--header-background-color']).toBe(`var(--color-${theeeme.color_03})`);
    expect(theme['--header-color']).toBe(`var(--color-${theeeme.color_05})`);
    const ratio = contrastRatio(tokens[theeeme.color_05], tokens[theeeme.color_03]);
    expect(ratio, `${theeeme.name}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  test('the old white header failed on some palettes (the reason for the change)', () => {
    const failing = THEEEMES.filter(
      (t) => contrastRatio(tokens.white, tokens[t.color_03]) < AA_NORMAL
    ).map((t) => t.name);
    expect(failing.length).toBeGreaterThan(0);
  });

  test("App.css lets the page override HDS's header text colour", () => {
    const css = readFileSync('src/App.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /([^{}]*\bth)\s*\{[^}]*color:\s*var\(--header-color/.exec(css);
    expect(rule, 'no rule paints th with --header-color').not.toBeNull();
    // HDS's is `.table.dark th` (two classes and a type): this must outweigh it.
    expect(rule[1]).toMatch(/\.table-wrap\s+table\[class\]\s+th/);
  });

  test("every page hands its tables the hook's theme, none builds its own", () => {
    for (const page of ['ManageInvitesPage', 'MyBookingsPage', 'OwnerBookingsPage', 'UserPage']) {
      const src = readFileSync(`src/pages/${page}.jsx`, 'utf8');
      expect(src, page).toContain('theme={tableTheme}');
      expect(src, page).not.toContain('--header-background-color');
    }
  });
});

// ── The filter chips ───────────────────────────────────────────────────
// An unpressed chip is `color_01`'s light shade with `color_01` text where that
// reads at 4.5:1, else `color_04`. Judged with this file's own formula.
describe('the text of an unpressed filter chip', () => {
  const tokens = loadTokenHexMap();
  const tokenOf = (cssValue) => tokenNameFrom(cssValue, 'chip text');

  test.each(THEEEMES)('$name — the chip text meets AA on its light fill', (theeeme) => {
    const { text, background } = chipColors(theeeme);
    expect(background).toBe(`var(--color-${theeeme.color_01}-light)`);
    const ratio = contrastRatio(tokens[tokenOf(text)], tokens[`${theeeme.color_01}-light`]);
    expect(ratio, `${theeeme.name}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  test('only Bussi and Tiili keep color_01 as the text; the other ten take color_04', () => {
    const keeps = THEEEMES.filter((t) => chipColors(t).text === `var(--color-${t.color_01})`).map(
      (t) => t.name
    );
    expect(keeps).toEqual(['Bussi', 'Tiili']);
  });

  test('a theeeme without color_01 has no chip colours (the stylesheet decides)', () => {
    expect(chipColors({})).toBeNull();
    expect(chipColors(null)).toBeNull();
  });
});
