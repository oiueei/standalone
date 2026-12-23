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
import en from '../i18n/locales/en.json';

// Answering a notice takes it off the page, and the button that was pressed with it:
// the focus has to go to the next notice, the previous one, or the page's main area.

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const asked = (n) => ({
  code: `NTC00${n}`,
  created: `2027-01-0${n}T10:00:00Z`,
  type: 'CEDE_REQUESTED',
  payload: {
    thing_headline: `Van ${n}`,
    requester_name: `Lele${n}`,
    booking_code: `ASK00${n}`,
    thing_code: `VAN00${n}`,
    start_date: '2027-01-09',
    end_date: '2027-01-10',
    start_time: '08:00',
    end_time: '12:00',
  },
});

const renderInbox = async (notices, { withStart = false } = {}) => {
  apiFetch.mockImplementation((url, opts = {}) =>
    opts.method === 'POST' ? ok({ status: 'ok', outcome: 'kept' }) : ok(notices)
  );
  render(
    <MemoryRouter>
      <main id="main" tabIndex={-1}>
        {withStart && <div id="content-start" tabIndex={-1} />}
        <InboxNotifications />
      </main>
    </MemoryRouter>
  );
  await settle(apiFetch);
  await screen.findAllByRole('button', { name: en.cede.keep });
};
const notice = (n) => document.getElementById(`inbox-notice-NTC00${n}`);
const keepOf = (n) => within(notice(n)).getByRole('button', { name: en.cede.keep });
const press = (button) => {
  act(() => button.focus());
  fireEvent.click(button);
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the inbox keeps the focus when a notice is answered', () => {
  test('"Keep it" hands the focus to the next notice', async () => {
    await renderInbox([asked(1), asked(2), asked(3)]);

    press(keepOf(2));

    await waitFor(() => expect(notice(2)).toBeNull());
    expect(notice(3)).toContainElement(document.activeElement);
  });

  test('the last notice hands it to the previous one', async () => {
    await renderInbox([asked(1), asked(2)]);

    press(keepOf(2));

    await waitFor(() => expect(notice(2)).toBeNull());
    expect(notice(1)).toContainElement(document.activeElement);
  });

  test('giving it up from its dialog does the same', async () => {
    await renderInbox([asked(1), asked(2)]);
    const give = within(notice(1)).getByRole('button', { name: en.cede.give });
    press(give);
    const dialog = await screen.findByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: en.cede.give }));

    await waitFor(() => expect(notice(1)).toBeNull());
    await waitFor(() => expect(notice(2)).toContainElement(document.activeElement));
  });

  test('the only notice leaves the focus on the main area of the page', async () => {
    await renderInbox([asked(1)]);

    press(keepOf(1));

    await waitFor(() => expect(notice(1)).toBeNull());
    expect(screen.getByRole('main')).toHaveFocus();
  });

  test('the only notice leaves the focus on the start of the content when the page has one', async () => {
    await renderInbox([asked(1)], { withStart: true });

    press(keepOf(1));

    await waitFor(() => expect(notice(1)).toBeNull());
    expect(document.getElementById('content-start')).toHaveFocus();
  });

  test('the x of a notice hands the focus on as well', async () => {
    await renderInbox([asked(1), asked(2)]);
    const close = within(notice(1)).getByRole('button', { name: en.home.dismiss });

    press(close);

    await waitFor(() => expect(notice(1)).toBeNull());
    expect(notice(2)).toContainElement(document.activeElement);
  });
});
