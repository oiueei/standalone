import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ receives_requests: false }),
    })
  ),
}));

import AccountMenu from '../components/AccountMenu';
import CollectionMenu from '../components/CollectionMenu';
import CollectionSettingsMenu from '../components/CollectionSettingsMenu';
import ShareCollectionMenu from '../components/ShareCollectionMenu';

/**
 * The corner of a collection's hero holds up to four disclosure menus. Each one closes
 * when the focus leaves it (Tab past its last link), and opening one closes the others, so
 * two panels are never open over each other. A blur with no target is not "left": Safari
 * does not focus a link on click, so the trigger blurs into nothing just before the click
 * lands.
 */
const idle = { download: () => {}, downloading: false, error: '' };
const DOWNLOADS = { active: null, calendar: idle, stats: idle, collectionExport: idle };

function renderCorner() {
  localStorage.setItem('userCode', 'ABC123');
  return render(
    <MemoryRouter>
      <span className="hero-corners">
        <AccountMenu />
        <CollectionSettingsMenu code="COL001" kind="LIBRARY" />
        <CollectionMenu code="COL001" kind="LIBRARY" headline="Tools" downloads={DOWNLOADS} />
        <ShareCollectionMenu code="COL001" isPublic collectionKind="LIBRARY" headline="Tools" />
      </span>
      <button type="button">Somewhere else</button>
    </MemoryRouter>
  );
}

const open = async (name) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};
const expanded = (name) => screen.getByRole('button', { name }).getAttribute('aria-expanded');

beforeEach(() => localStorage.clear());

describe.each([
  ['the pencil menu', 'Settings', () => screen.getByRole('link', { name: 'Availability' })],
  [
    'the collection menu',
    'Collection options',
    () => screen.getByRole('button', { name: /Download the whole collection/ }),
  ],
])('%s closes when the focus leaves it', (_what, trigger, lastEntry) => {
  test('Tab out of its last entry, to something else on the page, closes the panel', async () => {
    renderCorner();
    await open(trigger);
    expect(expanded(trigger)).toBe('true');

    fireEvent.blur(lastEntry(), {
      relatedTarget: screen.getByRole('button', { name: 'Somewhere else' }),
    });

    expect(expanded(trigger)).toBe('false');
  });

  test('moving between its own entries does not', async () => {
    renderCorner();
    await open(trigger);

    fireEvent.blur(screen.getByRole('button', { name: trigger }), { relatedTarget: lastEntry() });

    expect(expanded(trigger)).toBe('true');
  });

  test('a blur with no target does not either', async () => {
    renderCorner();
    await open(trigger);

    fireEvent.blur(screen.getByRole('button', { name: trigger }), { relatedTarget: null });

    expect(expanded(trigger)).toBe('true');
  });
});

describe('opening one menu closes the others', () => {
  const triggers = ['Your account', 'Settings', 'Collection options', 'Share collection'];

  test.each(
    triggers.flatMap((first) =>
      triggers.filter((t) => t !== first).map((second) => [first, second])
    )
  )('with %s open, opening %s closes it', async (first, second) => {
    renderCorner();
    await open(first);
    expect(expanded(first)).toBe('true');

    await open(second);

    expect(expanded(second)).toBe('true');
    expect(expanded(first)).toBe('false');
  });
});
