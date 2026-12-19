import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';

/**
 * `public/detect-lang.js` runs before React mounts, setting html[lang]
 * so the very first paint — and every crawler — sees the right language
 * instead of the static "en" in index.html. It has to stay a plain script a
 * browser can execute with nothing else loaded yet, so it can't import
 * anything this suite could unit-test directly; instead this evaluates the
 * real file's source in a sandboxed context with fake browser globals, the
 * same file a browser actually runs, not a copy of its logic.
 */
const SOURCE = fs.readFileSync('public/detect-lang.js', 'utf8');

function run(
  { storedLang, navigatorLanguage, navigatorLanguages, storageThrows, htmlClass } = {},
  { full = false } = {}
) {
  const documentElement = { lang: 'en', className: htmlClass ?? '' };
  const sandbox = {
    document: { documentElement },
    window: {
      localStorage: {
        getItem: (key) => {
          if (storageThrows) throw new Error('storage disabled');
          return key === 'i18nextLng' ? (storedLang ?? null) : null;
        },
      },
    },
    navigator: {
      language: navigatorLanguage,
      languages: navigatorLanguages,
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  return full ? documentElement : documentElement.lang;
}

describe('detect-lang.js', () => {
  test('a saved i18next choice wins over the browser language', () => {
    expect(run({ storedLang: 'ca', navigatorLanguage: 'en-US' })).toBe('ca');
  });

  test('falls back to navigator.language when nothing is saved', () => {
    expect(run({ navigatorLanguage: 'es-ES' })).toBe('es');
  });

  test('checks every entry in navigator.languages before giving up', () => {
    expect(run({ navigatorLanguages: ['fr-FR', 'ca-ES'], navigatorLanguage: 'fr-FR' })).toBe('ca');
  });

  test('a retired locale falls back to es, matching src/i18n/index.js', () => {
    // eu/gl map to es in the real i18n config's fallbackLng — the two must
    // agree, or the html[lang] the browser paints first disagrees with the
    // language i18next settles on once it loads.
    expect(run({ navigatorLanguage: 'eu' })).toBe('es');
    expect(run({ navigatorLanguage: 'gl-ES' })).toBe('es');
  });

  test('Portuguese is not a retired locale: it falls back to en like any other unsupported language', () => {
    expect(run({ navigatorLanguage: 'pt-BR' })).toBe('en');
    expect(run({ navigatorLanguage: 'pt-PT' })).toBe('en');
    expect(run({ navigatorLanguage: 'pt' })).toBe('en');
    // …and a later supported entry of the browser's list still wins over it.
    expect(run({ navigatorLanguages: ['pt-BR', 'ca-ES'], navigatorLanguage: 'pt-BR' })).toBe('ca');
  });

  test.each(['pt-BR', 'pt-PT', 'pt', 'eu', 'gl-ES', 'fr-FR'])(
    'for %s the script and i18next fallbackLng give the same language',
    async (code) => {
      const { default: i18n } = await import('../i18n');
      const fromI18next = i18n.services.languageUtils
        .getFallbackCodes(i18n.options.fallbackLng, code)
        .find((l) => ['en', 'es', 'ca'].includes(l));

      expect(run({ navigatorLanguage: code })).toBe(fromI18next);
    }
  );

  test('an unsupported, non-retired language falls back to en', () => {
    expect(run({ navigatorLanguage: 'fr-FR' })).toBe('en');
  });

  test('a locked-down localStorage does not stop the browser-language fallback', () => {
    expect(run({ storageThrows: true, navigatorLanguage: 'ca-ES' })).toBe('ca');
  });

  test('nothing usable at all still leaves a valid lang, not empty or undefined', () => {
    expect(run({})).toBe('en');
  });

  test('marks <html> with the js class so the crawler text can be hidden', () => {
    expect(run({ navigatorLanguage: 'es' }, { full: true }).className.split(' ')).toContain('js');
  });

  test('keeps a class <html> already had when it adds js', () => {
    const classes = run({ htmlClass: 'dark' }, { full: true }).className.split(' ');
    expect(classes).toContain('dark');
    expect(classes).toContain('js');
  });

  test('adds js even when localStorage is locked down', () => {
    expect(run({ storageThrows: true }, { full: true }).className.split(' ')).toContain('js');
  });
});

describe('the crawler text in #root (App.css)', () => {
  const CSS = fs.readFileSync('src/App.css', 'utf8');

  test('is hidden only for a page that runs script, and never the app\'s own <main id="main">', () => {
    // The app paints <main id="main"> as a direct child of #root too: a rule
    // simplified to `#root > main` would hide the whole app.
    expect(CSS).toMatch(/\.js #root > main:not\(#main\)\s*\{[^}]*visibility:\s*hidden/);
    expect(CSS).toMatch(/\.js #root > main:not\(#main\)\s*\{[^}]*max-height:\s*0/);
  });

  test('comes back after a few seconds if the main script never arrives', () => {
    const rule = CSS.match(/\.js #root > main:not\(#main\)\s*\{([^}]*)\}/)[1];
    expect(rule).toMatch(/animation:\s*crawler-text-fallback 0s 4s forwards/);
    expect(CSS).toMatch(
      /@keyframes crawler-text-fallback\s*\{\s*to\s*\{[^}]*visibility:\s*visible/
    );
  });
});
