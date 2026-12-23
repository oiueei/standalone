import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import en from '../i18n/locales/en.json';
import InlineConfirm from '../components/InlineConfirm';
import InboxNotifications from '../components/InboxNotifications';
import MyBookingsPage from '../pages/MyBookingsPage';
import HomePage from '../pages/HomePage';
import { settle } from './settle';

/**
 * Mobile first: every button a notice carries is the width of its column at every width,
 * one under the other, and a button that dismisses or cancels is a secondary one, not a
 * text link.
 */
const respond = (body) => ({ ok: true, status: 200, json: async () => body });
const has = (el, re) => [...el.classList].some((name) => re.test(name));
const wide = (el) => has(el, /fullWidth/i) || el.classList.contains('button-link--full');
const secondary = (el) => has(el, /secondary/) && !has(el, /supplementary/);
const small = (el) => has(el, /small/i);

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe('InlineConfirm', () => {
  const renderIt = () =>
    render(
      <InlineConfirm
        triggerLabel="Dismiss all"
        title="Dismiss all 3?"
        body="They are removed."
        confirmLabel="Dismiss all"
        onConfirm={() => {}}
      />
    );

  test('the confirm button and Cancel are one under the other, each the whole width, Cancel secondary', () => {
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss all' }));
    const panel = within(screen.getByText('Dismiss all 3?').closest('.thing-report-confirm'));
    const confirm = panel.getByRole('button', { name: 'Dismiss all' });
    const cancel = panel.getByRole('button', { name: en.common.cancel });

    expect(confirm.parentElement).toHaveClass('button-stack');
    expect(cancel.parentElement).toBe(confirm.parentElement);
    expect(wide(confirm)).toBe(true);
    expect(wide(cancel)).toBe(true);
    expect(secondary(cancel)).toBe(true);
    expect(small(cancel)).toBe(false);
  });
});

describe('the folded updates card of the inbox', () => {
  const broadcast = (n) => ({
    code: `BRD${n}`,
    type: 'BROADCAST',
    payload: { message: `News ${n}`, collection_headline: 'Tools', collection_code: 'COL001' },
    created: '2026-10-02T10:00:00Z',
  });

  test('Show and Dismiss all are secondary buttons, one under the other, the whole width', async () => {
    apiFetch.mockImplementation(() => Promise.resolve(respond([1, 2, 3, 4, 5].map(broadcast))));
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    const show = await screen.findByRole('button', { name: 'Show' });
    const dismissAll = screen.getByRole('button', { name: 'Dismiss all' });

    expect(show.parentElement).toHaveClass('button-stack');
    expect(dismissAll.parentElement).toBe(show.parentElement);
    for (const b of [show, dismissAll]) {
      expect(wide(b)).toBe(true);
      expect(secondary(b)).toBe(true);
    }
    expect(show).toHaveAttribute('aria-expanded', 'false');
    await settle(apiFetch);
  });
});

describe('the pair that answers a request to give a booking up, in My requests', () => {
  test('is the same pair as the inbox’s: one under the other, the whole width', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond({
          results: [
            {
              code: 'HELD01',
              status: 'ACCEPTED',
              thing_code: 'VAN001',
              thing_headline: 'Van',
              thing_type: 'ASSET_THING',
              collection_code: 'POOL01',
              collection_kind: 'POOL',
              owner_name: 'Lala',
              start_date: '2027-03-08',
              end_date: '2027-03-10',
              start_time: '18:00:00',
              end_time: '10:00:00',
              created: '2027-01-01T10:00:00Z',
              cede_request: {
                code: 'ASK001',
                requester_name: 'Lele',
                start_date: '2027-03-09',
                end_date: '2027-03-10',
                start_time: '08:00:00',
                end_time: '12:00:00',
              },
              displaces: null,
            },
          ],
          next: null,
        })
      )
    );
    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>
    );
    const give = (await screen.findAllByRole('button', { name: en.cede.give }))[0];
    const keep = screen.getAllByRole('button', { name: en.cede.keep })[0];

    expect(give.parentElement).toHaveClass('button-stack');
    expect(keep.parentElement).toBe(give.parentElement);
    expect(wide(give)).toBe(true);
    expect(wide(keep)).toBe(true);
    expect(small(give)).toBe(false);
    expect(small(keep)).toBe(false);
    await settle(apiFetch);
  });
});

describe('the Retry of Home’s notices', () => {
  const renderHome = () =>
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );

  test('the offline notice’s is the whole width, secondary, in a stack', async () => {
    apiFetch.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    localStorage.setItem('userCode', 'USR001');
    renderHome();

    const retry = await screen.findByRole('button', { name: en.common.retry });

    expect(retry.parentElement).toHaveClass('button-stack');
    expect(wide(retry)).toBe(true);
    expect(secondary(retry)).toBe(true);
    expect(small(retry)).toBe(false);
  });

  test('so is the section error’s', async () => {
    apiFetch.mockImplementation((url) =>
      Promise.resolve(
        url.includes('/auth/me/')
          ? respond({ code: 'USR001', name: 'Lala' })
          : { ok: false, status: 500, json: async () => ({}) }
      )
    );
    localStorage.setItem('userCode', 'USR001');
    renderHome();

    const retry = (await screen.findAllByRole('button', { name: en.common.retry }))[0];

    expect(retry.parentElement).toHaveClass('button-stack');
    expect(wide(retry)).toBe(true);
    expect(secondary(retry)).toBe(true);
    expect(small(retry)).toBe(false);
  });
});
