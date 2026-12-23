import { act, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import CollectionPage from '../pages/CollectionPage';

/**
 * The filter chips of a collection — by tag, and by who lends in a network — are one stop of
 * Tab each: a toolbar of buttons with a roving tabindex. Tab enters on the one pressed (or
 * «All»), the arrows move the focus without pressing, Home and End go to the ends and stop
 * there (the bar scrolls sideways: a jump to the far end would lose the reader).
 */
const lending = (code, owner, name, tags) => ({
  code,
  type: 'LEND_THING',
  status: 'ACTIVE',
  headline: `Thing ${code}`,
  owner,
  owner_name: name,
  tags,
  network_point: { display_name: name },
  created: '2026-09-01T10:00:00Z',
});

const NETWORK = {
  code: 'COL001',
  headline: 'Neighbourhood',
  description: '',
  kind: 'LIBRARY',
  mode: 'NETWORK',
  status: 'ACTIVE',
  visibility: 'PRIVATE',
  owner: 'FOUN01',
  owner_name: 'Lala',
  is_member: true,
  co_owners: [{ code: 'ENTA01', name: 'Lele' }],
  tags: ['Books', 'Tools', 'Toys'],
  invites: [],
  allowed_thing_types: ['LEND_THING'],
  is_paused: false,
  things: [
    lending('THG001', 'FOUN01', 'Lala', ['Books']),
    lending('THG002', 'ENTA01', 'Lele', ['Tools']),
    lending('THG003', 'ENTA01', 'Lele', ['Toys']),
  ],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'MEMB01');
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  apiFetch.mockImplementation(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(NETWORK) })
  );
});

async function openPage() {
  render(
    <MemoryRouter initialEntries={['/library/COL001']}>
      <Routes>
        <Route path="/library/:code/:curatorCode?" element={<CollectionPage />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByRole('toolbar', { name: 'Filter by tag' });
}

const chips = (toolbar) => [...toolbar.querySelectorAll('button')];
const stops = (toolbar) => chips(toolbar).filter((b) => b.tabIndex === 0);
const key = (el, k) => fireEvent.keyDown(el, { key: k });

describe.each([
  ['Filter by tag', 'a tag'],
  ['Who lends', 'who lends'],
])('the toolbar «%s»', (name) => {
  test('is a toolbar with its name, and Tab crosses it in one stop, on «All»', async () => {
    await openPage();
    const toolbar = screen.getByRole('toolbar', { name });

    expect(chips(toolbar).length).toBeGreaterThan(2);
    expect(stops(toolbar)).toHaveLength(1);
    expect(stops(toolbar)[0]).toHaveAttribute('aria-pressed', 'true');
    expect(stops(toolbar)[0].textContent).toMatch(/^All/);
  });

  test('the arrows move the focus along without pressing, and stop at the ends', async () => {
    await openPage();
    const toolbar = screen.getByRole('toolbar', { name });
    const [first, second, third] = chips(toolbar);
    const last = chips(toolbar).at(-1);
    act(() => first.focus());

    key(first, 'ArrowLeft');
    expect(document.activeElement).toBe(first); // no way round

    key(first, 'ArrowRight');
    expect(document.activeElement).toBe(second);
    expect(second).toHaveAttribute('aria-pressed', 'false');
    key(second, 'ArrowRight');
    expect(document.activeElement).toBe(third);
    key(third, 'ArrowLeft');
    expect(document.activeElement).toBe(second);

    key(second, 'End');
    expect(document.activeElement).toBe(last);
    key(last, 'ArrowRight');
    expect(document.activeElement).toBe(last); // no way round at this end either
    key(last, 'Home');
    expect(document.activeElement).toBe(first);
  });

  test('the stop follows the chip that had the focus last', async () => {
    await openPage();
    const toolbar = screen.getByRole('toolbar', { name });
    const [first, second] = chips(toolbar);
    act(() => first.focus());
    key(first, 'ArrowRight');

    expect(stops(toolbar)).toEqual([second]);
  });

  test('the chip that takes the focus is brought into sight along the bar, not down the page', async () => {
    await openPage();
    const toolbar = screen.getByRole('toolbar', { name });
    const [first] = chips(toolbar);
    act(() => first.focus());
    Element.prototype.scrollIntoView.mockClear();

    key(first, 'ArrowRight');

    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      inline: 'nearest',
      block: 'nearest',
    });
  });

  test('pressing a chip filters as before, and the stop is then the pressed one', async () => {
    await openPage();
    const toolbar = screen.getByRole('toolbar', { name });
    const target = chips(toolbar)[1];
    act(() => target.focus());

    fireEvent.click(target);

    const again = screen.getByRole('toolbar', { name });
    const pressed = chips(again).filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toBe(target.textContent);
    expect(stops(again)).toEqual(pressed);
  });
});
