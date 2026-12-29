import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';

import SiteFooter from '../components/SiteFooter';
import i18n from '../i18n';
import { declarations, declarationsInMedia, rulesFor, declared } from './cssRules';
import { switchLanguage } from './settle';
import { resetModules } from './resetModules';

// This file is about what a deployment with no forms of its own hosted elsewhere shows
// — the app's own contact page, `VITE_FEEDBACK_URL`, the server's request address. A
// core test cannot assume what `deployment/` holds, so the
// `externalForms` a deployment may have are switched off here by stubbing the helper
// that reads them; `externalForms.test.jsx` pins them on, with the module mocked.
vi.mock('../utils/externalForms', () => ({ externalFormUrl: () => null }));
// The pages a deployment may send "Request access" to (`requestAccessPaths`) and its own page
// about OIUEEI (`aboutPath`, which decides the tagline) are switched off the same way: this
// file pins what the standalone shows, whatever `deployment/` holds.
vi.mock('../deployment', async (orig) => ({
  ...(await orig()),
  requestAccessPaths: {},
  aboutPath: null,
  faqPath: null,
}));

/**
 * The colophon carries the public doors a signed-out reader has.
 *
 * `/legal` is the page the privacy claims tell you to go and check, and every
 * link to it used to sit behind a login or on a page only a joiner sees:
 * someone reading a public collection, the top of the entire funnel, could not
 * reach it. This link is what makes that public route reachable.
 *
 * The second link is a deployment's own "what this is" page, and upstream there
 * is none — so the footer must show one link, not a dead one.
 */
describe('SiteFooter', () => {
  test('always reaches the legal page, from any page, signed in or not', () => {
    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );

    expect(screen.getByRole('link', { name: /privacy & legal/i })).toHaveAttribute(
      'href',
      '/legal'
    );
  });

  test('offers no about link when the deployment has no such page', async () => {
    /* The module is mocked rather than read, so this holds on a deployment that
       *does* have an about page — where the real export is a path and asserting
       its absence would fail on the branch this indirection exists to serve. */
    await resetModules();
    vi.doMock('../deployment', () => ({
      aboutPath: null,
      faqPath: null,
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: Footer } = await import('../components/SiteFooter');

    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>
    );

    // A footer link to a route that 404s is worse than one link fewer.
    expect(screen.queryByRole('link', { name: /what oiueei is/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/welcome"]')).toBeNull();
    vi.doUnmock('../deployment');
  });

  test('still says where it was made', () => {
    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );
    // Twice in the document: the line that is seen and the one that is said.
    expect(screen.getAllByText(/Zona Franca/)).toHaveLength(2);
  });
});

/**
 * "Contact us" is the third door: it was a speech-bubble icon in
 * the corner of every hero, and there were too many icons up there. It sits in the
 * `<nav>` after the legal link, on every page and for everybody, signed in or not.
 */
describe('SiteFooter — "Contact us"', () => {
  const links = () => {
    const { container } = render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );
    return [...container.querySelectorAll('footer nav a')];
  };

  test('is a link to /contact inside the nav', () => {
    const contact = links().find((link) => link.textContent === 'Contact us');

    expect(contact).toHaveAttribute('href', '/contact');
  });

  test('comes after the legal link', () => {
    const hrefs = links().map((link) => link.getAttribute('href'));

    expect(hrefs.indexOf('/contact')).toBeGreaterThan(hrefs.indexOf('/legal'));
    expect(hrefs.indexOf('/legal')).not.toBe(-1);
  });

  test('is the last door of the nav: the colophon text follows it', () => {
    const all = links();

    expect(all[all.length - 1]).toHaveAttribute('href', '/contact');
  });
});

/**
 * One line from 768px: "Privacy & legal · Contact us · Made with ♥︎
 * in …", the doors and the colophon text side by side; under 768px the two lines it
 * always was. jsdom does no layout, so this pins what the component puts in the DOM
 * and what App.css declares and where — the rendering is for a browser.
 */
describe('SiteFooter — one line from 768px', () => {
  const renderFooter = () => {
    const { container } = render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );
    const footer = container.querySelector('footer');
    return {
      footer,
      // The page's own column, inside the footer's full-width background.
      inner: footer.querySelector('.site-footer-inner'),
      nav: footer.querySelector('nav'),
      sep: footer.querySelector('.site-footer-sep'),
    };
  };

  test('the separator is decoration: aria-hidden, in the column, outside the nav', () => {
    const { inner, nav, sep } = renderFooter();

    expect(sep).not.toBeNull();
    expect(sep).toHaveAttribute('aria-hidden', 'true');
    expect(sep.parentElement).toBe(inner);
    expect(nav.contains(sep)).toBe(false);
    expect(sep.textContent.trim()).toBe('·');
  });

  test('the text stays outside the nav, after the separator; the nav holds only links', () => {
    const { inner, nav, sep } = renderFooter();

    expect(nav.textContent).not.toMatch(/Zona Franca/);
    // Links, and the aria-hidden dot between two of them where the deployment has
    // an about page — never a count: that is one link upstream and two on a
    // deployment, and this file runs on both.
    expect(nav.querySelectorAll('a').length).toBeGreaterThan(0);
    for (const child of nav.children) {
      expect(child.tagName === 'A' || child.getAttribute('aria-hidden') === 'true').toBe(true);
    }
    // The colophon text is the node before "Back to top", the last thing in the footer.
    const colophon = inner.lastChild.previousSibling;
    expect(sep.compareDocumentPosition(colophon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(colophon.textContent).toMatch(/Zona Franca/);
  });

  /* What the line reads depends on whether the deployment has an about page, so
     both shapes mock the module rather than read it — the same reason as "offers
     no about link" above: read for real, one of them would fail on the branch
     that has the other shape. */
  const lineWith = async (aboutPath, faqPath = null) => {
    await resetModules();
    vi.doMock('../deployment', () => ({
      aboutPath,
      faqPath,
      externalForms: null,
      requestAccessPaths: {},
    }));
    // The line of doors and text is the same with or without a session; signed in, the
    // tagline above it (covered below) is not in the way of reading it.
    localStorage.setItem('userCode', 'ABC123');
    try {
      const { default: Footer } = await import('../components/SiteFooter');
      const { container } = render(
        <MemoryRouter>
          <Footer />
        </MemoryRouter>
      );
      return container.querySelector('footer').textContent.replace(/\s+/g, ' ').trim();
    } finally {
      localStorage.removeItem('userCode');
      vi.doUnmock('../deployment');
    }
  };

  test('upstream, with no about link, the line is the legal door, contact, then the text', async () => {
    expect(await lineWith(null)).toMatch(/^Privacy & legal · Contact us · Made with .*Zona Franca/);
  });

  test('a deployment with an about page puts it first, then legal, contact and the text', async () => {
    expect(await lineWith('/about-us')).toMatch(
      /^What OIUEEI is · Privacy & legal · Contact us · Made with .*Zona Franca/
    );
  });

  test('a deployment with both pages puts the FAQ between the about page and the legal door', async () => {
    expect(await lineWith('/about-us', '/help')).toMatch(
      /^What OIUEEI is · FAQ · Privacy & legal · Contact us · Made with .*Zona Franca/
    );
  });

  test('a FAQ page with no about page comes first', async () => {
    expect(await lineWith(null, '/help')).toMatch(
      /^FAQ · Privacy & legal · Contact us · Made with .*Zona Franca/
    );
  });

  test('from 768px the column is a flex row from the left, aligned on the middles of its items', () => {
    // The links are 44px tall and the text is not: without align-items the text
    // would sit on the baseline of the row, off the links' middle.
    const inner = '.site-footer-inner';
    expect(declarationsInMedia('(min-width: 768px)', inner, 'display')).toEqual(['flex']);
    expect(declarationsInMedia('(min-width: 768px)', inner, 'align-items')).toEqual(['center']);
    // From the left of the column — not centred any more.
    expect(declarationsInMedia('(min-width: 768px)', inner, 'justify-content')).toEqual([
      'flex-start',
    ]);
    // And outside the query it is not a flex row: two lines, as before.
    expect(declarations(inner, 'display')).toEqual(['flex']);
  });

  test('the footer is aligned to the left of the column, not centred', () => {
    expect(declarations('.site-footer', 'text-align')).toEqual(['left']);
  });

  test('its column is the page’s: the same width, centring and side padding as .page-container', () => {
    const [maxWidth] = declarations('.site-footer-inner', 'max-width');
    const [margin] = declarations('.site-footer-inner', 'margin');
    const [padding] = declarations('.site-footer-inner', 'padding');

    expect(maxWidth).toBe(declarations('.page-container', 'max-width')[0]);
    expect(margin).toBe(declarations('.page-container', 'margin')[0]);
    expect(maxWidth).toBe('1248px');
    // `padding: top sides bottom`: the sides must be the page container's own.
    const sides = padding.split(/\s+/)[1];
    expect(sides).toBe(declarations('.page-container', 'padding')[0]);
  });

  test('the first link has no padding on its left, so its first letter is on the column’s vertical', () => {
    const [rule] = rulesFor('.site-footer-links a:first-child');

    expect(declared(rule, 'padding-left')).toBe('0');
    // The others keep the 2xs on both sides, which is what spaces them from the dot.
    expect(declarations('.site-footer-links a', 'padding')).toEqual(['0 var(--spacing-2-xs)']);
  });

  test('the links stay 44px tall', () => {
    expect(declarations('.site-footer-links a', 'min-height')).toEqual(['44px']);
  });

  test('the separator is hidden below 768px and shown from there', () => {
    // On two lines it would hang at the end of the first. One `none` outside the
    // query and one `inline` inside it — nothing else says where it shows.
    expect(declarations('.site-footer-sep', 'display')).toEqual(['none', 'inline']);
    expect(declarationsInMedia('(min-width: 768px)', '.site-footer-sep', 'display')).toEqual([
      'inline',
    ]);
  });
});

/* Four doors do not fit one line of a 320px screen. jsdom paints nothing, so this pins the
   classes the component puts in the DOM and what App.css declares for them under 768px. */
describe('SiteFooter — where the links break under 768px', () => {
  const PHONE = '(max-width: 767px)';
  const footerWith = async (faqPath) => {
    await resetModules();
    vi.doMock('../deployment', () => ({
      aboutPath: '/about-us',
      faqPath,
      externalForms: null,
      requestAccessPaths: {},
    }));
    try {
      const { default: Footer } = await import('../components/SiteFooter');
      const { container } = render(
        <MemoryRouter>
          <Footer />
        </MemoryRouter>
      );
      return container.querySelector('footer nav');
    } finally {
      vi.doUnmock('../deployment');
    }
  };

  test('with a FAQ, the break is the dot between the FAQ and the legal door', async () => {
    const nav = await footerWith('/help');

    expect(nav).toHaveClass('site-footer-links', 'site-footer-links--faq');
    const breaks = nav.querySelectorAll('.site-footer-break');
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toHaveAttribute('aria-hidden', 'true');
    expect(breaks[0].previousSibling).toHaveAttribute('href', '/help');
    expect(breaks[0].nextSibling).toHaveAttribute('href', '/legal');
  });

  test('with none, the nav carries neither class', async () => {
    const nav = await footerWith(null);

    expect(nav.className).toBe('site-footer-links');
    expect(nav.querySelector('.site-footer-break')).toBeNull();
  });

  test('the nav wraps and the break takes a row of no height, only under 768px', () => {
    const nav = '.site-footer-links--faq';
    const gap = '.site-footer-links--faq > .site-footer-break';

    expect(declarationsInMedia(PHONE, nav, 'display')).toEqual(['flex']);
    expect(declarationsInMedia(PHONE, nav, 'flex-wrap')).toEqual(['wrap']);
    expect(declarationsInMedia(PHONE, gap, 'flex-basis')).toEqual(['100%']);
    expect(declarationsInMedia(PHONE, gap, 'height')).toEqual(['0']);
    expect(declarationsInMedia(PHONE, gap, 'overflow')).toEqual(['hidden']);
    // Nowhere else: from 768px it is an ordinary dot.
    expect(declarations(nav, 'display')).toEqual(['flex']);
    expect(declarations(gap, 'flex-basis')).toEqual(['100%']);
  });

  test('the dots keep their spaces and the second line starts on the column’s vertical', () => {
    expect(declarationsInMedia(PHONE, '.site-footer-links--faq > span', 'white-space')).toEqual([
      'pre',
    ]);
    expect(
      declarationsInMedia(PHONE, '.site-footer-links--faq > .site-footer-break + a', 'padding-left')
    ).toEqual(['0']);
  });

  test('has the link text in the three languages', async () => {
    const [en, es, ca] = await Promise.all(
      ['en', 'es', 'ca'].map((l) => import(`../i18n/locales/${l}.json`))
    );
    expect([en, es, ca].map((m) => m.default.footer.faq)).toEqual([
      'FAQ',
      'Preguntas frecuentes',
      'Preguntes freqüents',
    ]);
  });
});

expect.extend(toHaveNoViolations);

describe('SiteFooter — the tagline, only without a session', () => {
  const TAGLINE = 'OIUEEI · share what you have with the people around you';
  const renderFooter = () =>
    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );

  beforeEach(() => localStorage.clear());

  test('a signed-out reader sees it, and it leads to /login', () => {
    renderFooter();

    expect(screen.getByRole('link', { name: TAGLINE })).toHaveAttribute('href', '/login');
  });

  test('it comes before the doors', () => {
    renderFooter();

    const tagline = screen.getByRole('link', { name: TAGLINE });
    const legal = screen.getByRole('link', { name: /privacy & legal/i });
    expect(tagline.compareDocumentPosition(legal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('someone signed in does not get it', () => {
    localStorage.setItem('userCode', 'ABC123');
    renderFooter();

    expect(screen.queryByText(TAGLINE)).toBeNull();
    expect(screen.getByRole('link', { name: /privacy & legal/i })).toBeInTheDocument();
  });

  test('it asks nothing of the server', () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    renderFooter();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('the footer has no accessibility violations with it', async () => {
    const { container } = renderFooter();

    expect(await axe(container)).toHaveNoViolations();
  });

  test('on /login it is not there: it would link to the page it is on', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <SiteFooter />
      </MemoryRouter>
    );

    expect(screen.queryByText(TAGLINE)).toBeNull();
    expect(screen.getByRole('link', { name: /privacy & legal/i })).toBeInTheDocument();
  });

  test('on any other page without a session it is', () => {
    render(
      <MemoryRouter initialEntries={['/collections/COL001']}>
        <SiteFooter />
      </MemoryRouter>
    );

    expect(screen.getByRole('link', { name: TAGLINE })).toHaveAttribute('href', '/login');
  });

  test('a deployment with a page of its own about OIUEEI does not get it, signed out or not', async () => {
    // That page is already in this footer ("What OIUEEI is"); the deployment's own
    // pages may not want a link to /login. The module is mocked, as above, so this
    // holds whatever `deployment/` really holds.
    await resetModules();
    vi.doMock('../deployment', () => ({
      aboutPath: '/about-us',
      faqPath: null,
      externalForms: null,
      requestAccessPaths: {},
    }));
    try {
      const { default: Footer } = await import('../components/SiteFooter');
      render(
        <MemoryRouter initialEntries={['/collections/COL001']}>
          <Footer />
        </MemoryRouter>
      );

      expect(screen.queryByText(TAGLINE)).toBeNull();
      expect(screen.getByRole('link', { name: /what oiueei is/i })).toHaveAttribute(
        'href',
        '/about-us'
      );
    } finally {
      vi.doUnmock('../deployment');
    }
  });

  test('it is a line of its own above the doors from 768px, with a 44px target', () => {
    expect(declarationsInMedia('(min-width: 768px)', '.site-footer-tagline', 'flex')).toEqual([
      '0 0 100%',
    ]);
    expect(declarations('.site-footer-tagline a', 'min-height')).toEqual(['44px']);
  });
});

describe('SiteFooter back to top', () => {
  const renderFooter = () =>
    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );

  test('is an anchor to <main> after the colophon, with a hidden arrow', () => {
    renderFooter();
    const link = screen.getByRole('link', { name: 'Back to top' });
    expect(link).toHaveAttribute('href', '#main');
    expect(link.className).toBe('site-footer-top');
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(link.closest('nav')).toBeNull();
    expect(link.closest('.site-footer-inner').lastElementChild).toBe(link);
  });

  test('is 44px tall, bold 20px and the footer text colour', () => {
    const value = (property) => declarations('.site-footer-top', property)[0];
    expect(value('min-height')).toBe('44px');
    expect(value('font-size')).toBe('var(--fontsize-body-xl)');
    expect(value('font-weight')).toBe('700');
    expect(value('color')).toBe('inherit');
  });

  test('is as wide as what it shows, and the auto margin puts it on the right', () => {
    const value = (property) => declarations('.site-footer-top', property);
    expect(value('width')).toContain('fit-content');
    expect(value('margin-left')).toContain('auto');
    // No rule makes it the whole row: its touch area would then be the whole row.
    expect(value('flex').filter((v) => /100%/.test(v))).toEqual([]);
    expect(value('width').filter((v) => /100%/.test(v))).toEqual([]);
    expect(value('justify-content')).toEqual([]);
  });

  test('is not drawn from 992px', () => {
    expect(declarationsInMedia('(min-width: 992px)', '.site-footer-top', 'display')).toEqual([
      'none',
    ]);
  });

  test('scrolls smoothly only for those who have not asked for less motion', () => {
    expect(
      declarationsInMedia('(prefers-reduced-motion: no-preference)', 'html', 'scroll-behavior')
    ).toEqual(['smooth']);
  });

  test('has its text in the three languages', async () => {
    const [en, es, ca] = await Promise.all(
      ['en', 'es', 'ca'].map((l) => import(`../i18n/locales/${l}.json`))
    );
    expect([en, es, ca].map((m) => m.default.footer.backToTop)).toEqual([
      'Back to top',
      'Volver arriba',
      'Torna amunt',
    ]);
  });
});

/**
 * The link to the page on screen says so, and stays a link: a dead one would confuse whoever
 * uses a keyboard or a screen reader.
 */
describe('SiteFooter — the page on screen', () => {
  const PER_LANGUAGE = {
    aboutPath: { en: '/about-us', es: '/es/about-us', ca: '/ca/about-us' },
    faqPath: { en: '/help', es: '/es/help', ca: '/ca/help' },
  };

  const footerAt = async (path, paths, language = 'en') => {
    await resetModules();
    vi.doMock('../deployment', () => ({ ...paths, externalForms: null, requestAccessPaths: {} }));
    const { default: i18n } = await import('i18next');
    await switchLanguage(i18n, language);
    const { default: Footer } = await import('../components/SiteFooter');
    const { container, unmount } = render(
      <MemoryRouter initialEntries={[path]}>
        <Footer />
      </MemoryRouter>
    );
    const links = [...container.querySelectorAll('footer nav a')];
    const read = {
      hrefs: links.map((link) => link.getAttribute('href')),
      current: links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.getAttribute('href')),
      disabled: links.filter((link) => link.getAttribute('aria-disabled') !== null),
    };
    unmount();
    vi.doUnmock('../deployment');
    await switchLanguage(i18n, 'en');
    return read;
  };

  const AS_TEXT = { aboutPath: '/about-us', faqPath: '/help' };

  test.each(['/about-us', '/help', '/legal', '/contact'])(
    'on %s only its own link is marked, and it is still a link',
    async (path) => {
      const { hrefs, current, disabled } = await footerAt(path, AS_TEXT);

      expect(hrefs).toEqual(['/about-us', '/help', '/legal', '/contact']);
      expect(current).toEqual([path]);
      expect(disabled).toEqual([]);
    }
  );

  test('elsewhere none is', async () => {
    expect((await footerAt('/stall/ABC123', AS_TEXT)).current).toEqual([]);
  });

  test.each([
    ['es', '/es/about-us', '/es/help'],
    ['ca', '/ca/about-us', '/ca/help'],
    ['en', '/about-us', '/help'],
  ])('with an address per language, the %s footer links to its own', async (language, ...own) => {
    const { hrefs } = await footerAt('/legal', PER_LANGUAGE, language);

    expect(hrefs.slice(0, 2)).toEqual(own);
  });

  test('a page open in another language of it is still the one on screen', async () => {
    const { current } = await footerAt('/es/help', PER_LANGUAGE, 'ca');

    expect(current).toEqual(['/ca/help']);
  });

  test('App.css marks it without taking the link away: no underline, the arrow cursor', () => {
    const selector = ".site-footer-links a[aria-current='page']";

    expect(declarations(selector, 'text-decoration')).toEqual(['none']);
    expect(declarations(selector, 'cursor')).toEqual(['default']);
    // The same colour and weight as the others, and still pressable.
    for (const property of ['color', 'font-weight', 'pointer-events'])
      expect(declarations(selector, property)).toEqual([]);
  });
});

describe('SiteFooter — the heart is said as a word', () => {
  // The text nodes of the footer: a screen reader takes what is out of the flow (an `sr-only`
  // in the middle of a sentence) as a piece of its own, so one node has to say it all.
  const textNodes = () => {
    const walker = document.createTreeWalker(
      document.querySelector('footer'),
      NodeFilter.SHOW_TEXT
    );
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  };

  test.each([
    ['en', 'Made with love in Zona Franca, Barcelona, Catalonia, Spain, EU'],
    ['es', 'Hecho con amor en la Zona Franca, Barcelona, Cataluña, España, UE'],
    ['ca', 'Fet amb amor a la Zona Franca, Barcelona, Catalunya, Espanya, UE'],
  ])('in %s it is said in one piece and looks as it did', async (language, spoken) => {
    await switchLanguage(i18n, language);
    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );

    const said = textNodes().filter((node) => node.nodeValue === spoken);
    expect(said).toHaveLength(1);
    expect(said[0].parentElement.closest('[aria-hidden="true"]')).toBeNull();

    const seen = screen.getByText(i18n.t('footer.madeIn'));
    expect(seen).toHaveAttribute('aria-hidden', 'true');
    // One box in the colophon's flex row holds both.
    expect(said[0].parentElement.parentElement).toBe(seen.parentElement);
    expect(seen.parentElement.parentElement).toHaveClass('site-footer-inner');
    await switchLanguage(i18n, 'en');
  });
});
