import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

vi.mock('../services/api', async (importOriginal) => {
  const { codedErrorMessage } = await importOriginal();
  return {
    apiFetch: vi.fn(),
    getCsrfToken: vi.fn(() => 'mock-csrf'),
    extractApiError: () => null,
    codedErrorMessage,
  };
});

import { apiFetch } from '../services/api';
import ThingLinkbox from '../components/ThingLinkbox';
import MyBookingsPage from '../pages/MyBookingsPage';
import OwnerBookingsPage from '../pages/OwnerBookingsPage';
import { mockMatchMedia, PHONE } from './matchMedia';
import { settle } from './settle';

/**
 * Buttons that are the same on every row or card say which thing they act on to a screen
 * reader (their name starts with what is on screen, WCAG 2.5.3), and so does the notice
 * that follows: the focus moves to the next row, and «Request cancelled.» heard there
 * reads as if that row had been the one.
 */

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
const refused = () => Promise.resolve({ ok: false, status: 500, json: async () => ({}) });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

const thing = (over) => ({
  type: 'GIFT_THING',
  headline: 'Cot',
  status: 'ACTIVE',
  owner: 'USR001',
  thumbnail_url: '',
  gallery_urls: [],
  transfer_count: 0,
  ...over,
});

describe('a card’s Edit and Delete', () => {
  test.each([
    ['ACTIVE', ['Edit', 'Delete']],
    ['TAKEN', ['Edit']],
    ['INACTIVE', ['Edit', 'Delete']],
  ])('%s: each card names its own thing', async (status, actions) => {
    apiFetch.mockImplementation(() => ok([]));
    render(
      <MemoryRouter>
        <ThingLinkbox
          thing={thing({ code: 'THG001', headline: 'Cot', status })}
          userCode="USR001"
        />
        <ThingLinkbox
          thing={thing({ code: 'THG002', headline: 'Drill', status })}
          userCode="USR001"
        />
      </MemoryRouter>
    );
    await settle(apiFetch);

    for (const action of actions) {
      for (const name of ['Cot', 'Drill']) {
        const role = action === 'Edit' ? 'link' : 'button';
        const control = screen.getByRole(role, { name: `${action}: ${name}` });
        expect(control).toHaveTextContent(action);
      }
    }
  });

  test('the delete a collection’s owner has on a member’s thing names it too', async () => {
    apiFetch.mockImplementation(() => ok([]));
    render(
      <MemoryRouter>
        <ThingLinkbox
          thing={thing({ code: 'THG001', owner: 'OTHER1' })}
          userCode="USR001"
          collectionCode="COL001"
          collectionOwner="USR001"
        />
      </MemoryRouter>
    );
    await settle(apiFetch);
    expect(screen.getByRole('button', { name: 'Delete: Cot' })).toBeInTheDocument();
  });
});

const booking = (n, over = {}) => ({
  code: `BKG00${n}`,
  status: 'PENDING',
  thing_code: `THG00${n}`,
  thing_headline: ['Cot', 'Drill', 'Tent'][n - 1],
  thing_type: 'LEND_THING',
  owner_name: 'Lala',
  requester_name: 'Lele',
  start_date: '2099-09-01',
  end_date: '2099-09-08',
  created: '2026-08-01T10:00:00Z',
  ...over,
});

function api(results, post = () => ok({})) {
  apiFetch.mockImplementation((url, opts) => {
    if (opts?.method === 'POST') return post(url);
    if (url === '/api/v1/swaps/') return ok([]);
    return ok({ results, next: null });
  });
}

const show = async (page) => {
  render(<MemoryRouter>{page}</MemoryRouter>);
  await settle(apiFetch);
};

const name = (title) => `Cancel this booking request: ${title}`;

describe('My requests', () => {
  test('each row’s cancel names its thing and starts with what is on screen', async () => {
    api([booking(1), booking(2)]);
    await show(<MyBookingsPage />);

    const cot = screen.getByRole('button', { name: name('Cot') });
    expect(screen.getByRole('button', { name: name('Drill') })).not.toBe(cot);
  });

  test('the bubble over the icon stays short', async () => {
    api([booking(1)]);
    await show(<MyBookingsPage />);

    fireEvent.focus(screen.getByRole('button', { name: name('Cot') }));

    expect(document.querySelector('.tooltip-button-bubble')).toHaveTextContent(
      /^Cancel this booking request$/
    );
  });

  test('on a phone the card’s button names it too', async () => {
    const media = mockMatchMedia({ [PHONE]: true });
    try {
      api([booking(1)]);
      await show(<MyBookingsPage />);

      const button = screen.getByRole('button', { name: name('Cot') });
      expect(button).toHaveTextContent('Cancel this booking request');
    } finally {
      media.restore();
    }
  });

  test('cancelling the second row says the second title, with the focus on the third', async () => {
    api([booking(1), booking(2), booking(3)]);
    await show(<MyBookingsPage />);
    const button = screen.getByRole('button', { name: name('Drill') });
    act(() => button.focus());

    fireEvent.click(button);

    expect(await screen.findByText('Request cancelled: Drill.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tent' })).toHaveFocus();
  });

  test('a refusal names the thing it was about', async () => {
    api([booking(1), booking(2)], refused);
    await show(<MyBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: name('Drill') }));

    expect(await screen.findByText('Error cancelling request: Drill.')).toBeInTheDocument();
  });

  test('the title is the one in the reader’s language', async () => {
    api([booking(1, { thing_headline: '{"en": "Cradle", "es": "Cuna"}' })]);
    await show(<MyBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: name('Cradle') }));

    expect(await screen.findByText('Request cancelled: Cradle.')).toBeInTheDocument();
  });

  test.each([
    ['Give it up', 'ceded', 'Booking given up: Drill.'],
    ['Keep it', 'kept', "You're keeping your booking: Drill."],
  ])('%s says which booking', async (label, outcome, message) => {
    api(
      [
        booking(1),
        booking(2, {
          status: 'ACCEPTED',
          thing_type: 'ASSET_THING',
          cede_request: { code: 'REQ001', start_date: '2099-09-01', end_date: '2099-09-02' },
        }),
      ],
      () => ok({ outcome })
    );
    await show(<MyBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: label }));
    if (outcome === 'ceded') {
      fireEvent.click(screen.getAllByRole('button', { name: label }).at(-1));
    }

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('Requests to me', () => {
  test.each([
    ['Confirm this request: Drill', "Request confirmed: Drill. We've let them know."],
    ['Decline this request: Drill', "Request declined: Drill. We've let them know."],
  ])('%s says which thing', async (label, message) => {
    api([booking(2)]);
    await show(<OwnerBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: label }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  test('a refusal with no words from the server names the thing', async () => {
    api([booking(2)], refused);
    await show(<OwnerBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm this request: Drill' }));

    expect(
      await screen.findByText("Couldn't answer that request: Drill. Please try again.")
    ).toBeInTheDocument();
  });

  test('a cancelled reservation is named', async () => {
    api([booking(2, { status: 'ACCEPTED', thing_type: 'RESERVE_THING' })]);
    await show(<OwnerBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel reservation: Drill' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reservation' }));

    expect(
      await screen.findByText('Reservation cancelled: Drill. The member has been told.')
    ).toBeInTheDocument();
  });

  test('a returned loan is named in the notice, and its row keeps the date alone', async () => {
    api(
      [booking(2, { status: 'ACCEPTED', start_date: '2020-01-01', can_mark_returned: true })],
      () => ok({ returned_at: '2026-12-29T10:00:00Z' })
    );
    await show(<OwnerBookingsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Mark as returned: Drill' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as returned' }));

    expect(await screen.findByText('Returned on 29/12/2026: Drill.')).toBeInTheDocument();
    expect(screen.getByText('Returned on 29/12/2026')).toBeInTheDocument();
  });

  const onLoan = { status: 'ACCEPTED', start_date: '2020-01-01' };
  const ROWS = [
    ['Confirm this request', {}],
    ['Decline this request', {}],
    ['Cancel reservation', { status: 'ACCEPTED', thing_type: 'RESERVE_THING' }],
    ['Cancel order', { status: 'ACCEPTED', thing_type: 'ORDER_THING' }],
    ['Mark as returned', { ...onLoan, can_mark_returned: true }],
    ['Remind them to return it', { ...onLoan, can_remind_return: true }],
  ];

  describe.each([
    ['in the table', false],
    ['on a phone’s card', true],
  ])('%s', (_, phone) => {
    test.each(ROWS)('%s names the thing of its row', async (action, over) => {
      const media = phone ? mockMatchMedia({ [PHONE]: true }) : null;
      try {
        api([booking(1, over), booking(2, over)]);
        await show(<OwnerBookingsPage />);

        for (const title of ['Cot', 'Drill']) {
          const button = screen.getByRole('button', { name: `${action}: ${title}` });
          // The name starts with what is on screen (WCAG 2.5.3): the words, or the bubble.
          if (!button.textContent) fireEvent.focus(button);
          expect(
            button.textContent || document.querySelector('.tooltip-button-bubble').textContent
          ).toBe(action);
          if (!phone) fireEvent.blur(button);
        }
      } finally {
        media?.restore();
      }
    });
  });
});
