import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../services/api', async (importOriginal) => {
  const { codedErrorMessage } = await importOriginal();
  return {
    apiFetch: vi.fn(),
    getCsrfToken: () => 'tok',
    extractApiError: () => null,
    codedErrorMessage,
  };
});

import { apiFetch } from '../services/api';
import OwnerBookingsPage from '../pages/OwnerBookingsPage';
import { settle } from './settle';

/**
 * Deciding a request, cancelling a reservation or marking a loan returned moves the row
 * between the page's tables, and the button pressed goes with it. The focus must not fall
 * to the page: it goes to the notice that says what happened.
 */
const booking = (over = {}) => ({
  code: 'BKG001',
  status: 'PENDING',
  thing_code: 'THG001',
  thing_headline: 'Cordless drill',
  thing_type: 'LEND_THING',
  thing_is_endless: false,
  requester_name: 'Lele',
  start_date: '2025-09-01',
  end_date: '2025-09-08',
  created: '2026-08-01T10:00:00Z',
  ...over,
});

const mockApi = (results, postBody = {}) =>
  apiFetch.mockImplementation((url, opts) =>
    opts?.method === 'POST'
      ? Promise.resolve({ ok: true, status: 200, json: async () => postBody })
      : Promise.resolve({ ok: true, status: 200, json: async () => ({ results, next: null }) })
  );

const renderPage = () =>
  render(
    <MemoryRouter>
      <OwnerBookingsPage />
    </MemoryRouter>
  );

// A real press focuses the button first; `fireEvent.click` does not.
const press = (button) => {
  act(() => button.focus());
  fireEvent.click(button);
};

// The notice that says what happened holds the focus.
const noticeHas = (text) => {
  const el = document.activeElement;
  expect(el).not.toBe(document.body);
  expect(el).toHaveTextContent(text);
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(async () => {
  await settle(apiFetch);
  vi.restoreAllMocks();
});

describe('OwnerBookingsPage — where the focus goes when the pressed button leaves', () => {
  test('accepting a request: to the notice that says it was confirmed', async () => {
    mockApi([booking()]);
    renderPage();
    press(await screen.findByRole('button', { name: /^Confirm this request: / }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Confirm this request: / })).toBeNull()
    );
    // The button is renamed while the request is on its way: wait for the focus itself.
    await waitFor(() => noticeHas('Request confirmed'));
  });

  test('declining a request: to the notice', async () => {
    mockApi([booking()]);
    renderPage();
    press(await screen.findByRole('button', { name: /^Decline this request: / }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Decline this request: / })).toBeNull()
    );
    await waitFor(() => expect(document.activeElement.closest('.toast-notice')).not.toBeNull());
  });

  test('cancelling a reservation, from its dialog: to the notice', async () => {
    mockApi([
      booking({
        thing_type: 'RESERVE_THING',
        status: 'ACCEPTED',
        start_date: '2099-01-10',
        end_date: '2099-01-11',
        start_time: '10:00:00',
        end_time: '11:30:00',
      }),
    ]);
    renderPage();
    press(await screen.findByRole('button', { name: /^Cancel reservation: / }));
    const dialog = await screen.findByRole('dialog');

    press(within(dialog).getByRole('button', { name: 'Cancel reservation' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByText(/member has been told/i)).toBeInTheDocument());
    noticeHas(/member has been told/i);
  });

  test('marking a loan returned, from its dialog: to the notice', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T12:00:00'));
    mockApi(
      [
        booking({
          code: 'OUT001',
          status: 'ACCEPTED',
          thing_headline: 'Drill',
          start_date: '2026-10-01',
          end_date: '2026-10-12',
          can_mark_returned: true,
          returned_at: null,
        }),
      ],
      { returned_at: '2026-10-07T10:00:00Z', end_date: '2026-10-07' }
    );
    renderPage();
    await screen.findByText('Drill');
    press(screen.getByRole('button', { name: /^Mark as returned: / }));
    const dialog = await screen.findByRole('dialog');

    press(within(dialog).getByRole('button', { name: 'Mark as returned' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByText('Returned on 07/10/2026: Drill.');
    expect(screen.getByText('Returned on 07/10/2026')).toBeInTheDocument();
    noticeHas('Returned on 07/10/2026: Drill.');
    vi.useRealTimers();
  });
});
