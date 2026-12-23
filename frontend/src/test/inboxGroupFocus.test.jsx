import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import InboxNotifications from '../components/InboxNotifications';
import { settle } from './settle';

/**
 * The two cards that stand for several notices — the summary of requests and the folded
 * updates — take the pressed button with them when they go: «Dismiss all» and the summary's
 * X. The focus goes to the next notice that is left, else the start of the content, else
 * `<main>`.
 */
const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

const broadcast = (n) => ({
  code: `BRD${n}`,
  type: 'BROADCAST',
  payload: { message: `News ${n}`, collection_headline: 'Tools', collection_code: 'COL001' },
  created: '2026-10-02T10:00:00Z',
});
const requested = (n) => ({
  code: `REQ${n}`,
  type: 'BOOKING_REQUESTED',
  payload: {
    thing_headline: `Thing ${n}`,
    requester_name: 'Lili',
    booking_code: `BKG${n}`,
    thing_code: `THG${n}`,
    collection_code: 'COL001',
  },
  created: '2026-10-02T10:00:00Z',
});
const question = {
  code: 'FAQ001',
  type: 'FAQ_QUESTION',
  payload: {
    thing_headline: 'A ladder',
    questioner_name: 'Lili',
    thing_code: 'THG099',
    collection_code: 'COL001',
  },
  created: '2026-10-02T09:00:00Z',
};

const FIVE = [1, 2, 3, 4, 5].map(broadcast);
const FOUR = [1, 2, 3, 4].map(requested);

const setApi = (inbox) =>
  apiFetch.mockImplementation((url, options) => {
    if (options?.method === 'DELETE') return ok(null);
    if (url.startsWith('/api/v1/owner-bookings/')) return ok({ results: [], next: null });
    return ok(inbox);
  });

const renderInbox = () =>
  render(
    <MemoryRouter>
      <main id="main" tabIndex={-1}>
        <div id="content-start" tabIndex={-1} />
        <InboxNotifications />
      </main>
    </MemoryRouter>
  );

const press = (button) => {
  act(() => button.focus());
  fireEvent.click(button);
};

const dismissAll = async () => {
  press(await screen.findByRole('button', { name: 'Dismiss all' }));
  const panel = within(screen.getByText('Dismiss all 5?').closest('.thing-report-confirm'));
  press(panel.getByRole('button', { name: 'Dismiss all' }));
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

// The X of the summary card: the Dismiss button inside the card that links to the requests.
const summaryX = async () => {
  await screen.findByRole('link', { name: 'See them all' });
  return within(document.getElementById('inbox-summary')).getByRole('button', { name: 'Dismiss' });
};

describe('Dismiss all', () => {
  test('goes to the notice that is left', async () => {
    setApi([question, ...FIVE]);
    renderInbox();

    await dismissAll();

    await waitFor(() => expect(screen.queryByText('5 updates')).toBeNull());
    expect(document.activeElement.closest('[id^="inbox-notice-"]')).toHaveTextContent(/A ladder/);
    await settle(apiFetch);
  });

  test('with nothing left, to the start of the content', async () => {
    setApi(FIVE);
    renderInbox();

    await dismissAll();

    await waitFor(() => expect(screen.queryByText('5 updates')).toBeNull());
    expect(document.getElementById('content-start')).toHaveFocus();
    await settle(apiFetch);
  });
});

describe('the summary card’s X', () => {
  test('goes to the notice that is left', async () => {
    setApi([question, ...FOUR]);
    renderInbox();
    press(await summaryX());

    await waitFor(() => expect(screen.queryByRole('link', { name: 'See them all' })).toBeNull());
    expect(document.activeElement.closest('[id^="inbox-notice-"]')).toHaveTextContent(/A ladder/);
    await settle(apiFetch);
  });

  test('with nothing left, to the start of the content', async () => {
    setApi(FOUR);
    renderInbox();
    press(await summaryX());

    await waitFor(() => expect(document.getElementById('content-start')).toHaveFocus());
    await settle(apiFetch);
  });
});
