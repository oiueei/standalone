import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  extractApiError: vi.fn(() => Promise.resolve('')),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import ThingPage from '../pages/ThingPage';
import { settle } from './settle';
import en from '../i18n/locales/en.json';

/**
 * The decisions about a request sit in the hero of a thing's page, and once answered their
 * buttons go. The focus must not fall to the page: it goes to the notice that says what
 * happened.
 */
const reply = (data) =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) });

const setApi = (thing, calendar = []) =>
  apiFetch.mockImplementation((url, opts) => {
    if (opts?.method === 'POST') return reply({});
    if (/\/calendar\//.test(url)) return reply(calendar);
    if (/\/faq\//.test(url)) return reply({ results: [] });
    if (/\/transfers\//.test(url)) return reply({ total_transfers: 0, transfers: [] });
    if (/\/things\/[^/]+\//.test(url)) return reply(thing);
    return reply({});
  });

const thing = (over = {}) => ({
  code: 'THG001',
  type: 'GIFT_THING',
  headline: 'Lamp',
  status: 'TAKEN',
  owner: 'OWNER1',
  owner_name: 'Owner',
  can_manage: true,
  pending_booking: 'BK1',
  thumbnail_url: '',
  gallery_urls: [],
  transfer_count: 0,
  ...over,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/things/THG001']}>
      <Routes>
        <Route path="/things/:thingCode" element={<ThingPage />} />
      </Routes>
    </MemoryRouter>
  );

const press = (button) => {
  act(() => button.focus());
  fireEvent.click(button);
};

const onTheNotice = async (text) => {
  await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  expect(document.activeElement).toHaveTextContent(text);
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'OWNER1');
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => settle(apiFetch));

describe('ThingPage — where the focus goes when a decision leaves the hero', () => {
  test('declining a request: to the notice', async () => {
    setApi(thing(), [{ code: 'BK1', status: 'PENDING', requester_name: 'Lele' }]);
    renderPage();
    press(await screen.findByRole('button', { name: 'Decline request' }));

    await onTheNotice(en.thingPage.holdCancelled);
  });

  test('confirming the handover of a gift, from its dialog: to the notice', async () => {
    setApi(thing(), [{ code: 'BK1', status: 'PENDING', requester_name: 'Lele' }]);
    renderPage();
    press(await screen.findByRole('button', { name: 'Confirm request' }));
    const dialog = await screen.findByRole('dialog');

    press(within(dialog).getByRole('button', { name: 'Transfer ownership' }));

    await onTheNotice(en.thingPage.holdConfirmed);
  });

  test('confirming a loan request: to the notice', async () => {
    setApi(thing({ type: 'LEND_THING', status: 'ACTIVE' }), [
      {
        code: 'BK1',
        status: 'PENDING',
        requester_name: 'Lele',
        start_date: '2099-01-01',
        end_date: '2099-01-05',
      },
    ]);
    renderPage();
    press(await screen.findByRole('button', { name: 'Confirm request' }));

    await onTheNotice(en.thingPage.holdConfirmed);
  });
});
