import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';
import en from '../i18n/locales/en.json';

expect.extend(toHaveNoViolations);
window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
  ),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import AddThingPage from '../pages/AddThingPage';
import EditThingPage from '../pages/EditThingPage';
import RequestThingPage from '../pages/RequestThingPage';
import MyBookingsPage from '../pages/MyBookingsPage';
import OwnerBookingsPage from '../pages/OwnerBookingsPage';
import ThingInfoRows from '../components/ThingInfoRows';
import InboxNotifications from '../components/InboxNotifications';
import CollectionMenu from '../components/CollectionMenu';
import { formatBookingWhen, formatRequestedWhen } from '../utils/rental';
import { joinActions } from '../utils/joinActions';
import { settle } from './settle';
import declarePalette from './declarePalette';

/**
 * A studio's things are made to order: the thing says how far ahead and how many at a
 * time, the request page asks how many, for which day and a note, and an accepted order
 * can be cancelled from either list until its day.
 */
const respond = (data, ok = true, status = ok ? 200 : 400) => ({
  ok,
  status,
  json: () => Promise.resolve(data),
  clone() {
    return respond(data, ok, status);
  },
});

// "Today" for every test: Monday 1 June 2026, noon.
const TODAY = new Date(2026, 5, 1, 12, 0, 0);

const CAKE = {
  code: 'CAKE01',
  type: 'ORDER_THING',
  headline: 'Cheesecake',
  description: '',
  fee: '18.00',
  order_notice_days: 2,
  order_max_quantity: 4,
  collection_code: 'STUD01',
  collection_kind: 'STUDIO',
  collection_allowed_thing_types: ['ORDER_THING'],
  available_today: null,
  next_available: null,
  units: 1,
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'ABC123');
  declarePalette({
    color_01: 'bus',
    color_02: 'suomenlinna-light',
    color_03: 'copper',
    color_04: 'black',
    color_05: 'white',
    color_06: 'white',
  });
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

const sent = (method, pattern) => {
  const call = apiFetch.mock.calls.find(
    ([url, o]) => (o?.method || 'GET') === method && pattern.test(url)
  );
  return call && JSON.parse(call[1].body);
};

const typeDate = (container, id, value) => {
  const input = container.querySelector(`#${id}`);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input, { relatedTarget: document.body });
};

describe('the form of a studio’s thing', () => {
  async function renderAdd(kind, verbs) {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (url === '/api/v1/things/' && opts.method === 'POST')
        return Promise.resolve(respond({ code: 'NEW001' }));
      if (/\/collections\/[^/]+\//.test(url))
        return Promise.resolve(
          respond({ kind, headline: 'Group', mode: 'PROPRIETARY', allowed_thing_types: verbs })
        );
      return Promise.resolve(respond({}));
    });
    const view = render(
      <MemoryRouter initialEntries={['/studio/STUD01/add']}>
        <Routes>
          <Route path="/studio/:code/add" element={<AddThingPage />} />
          <Route path="*" element={<div data-testid="navigated" />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    await screen.findByLabelText(/Title/);
    return view;
  }

  test('asks how many days ahead and how many per order, with what they mean', async () => {
    await renderAdd('STUDIO', ['ORDER_THING']);

    expect(screen.getByRole('spinbutton', { name: en.thingForm.orderNoticeLabel })).toHaveValue(1);
    expect(screen.getByRole('spinbutton', { name: en.thingForm.orderMaxLabel })).toHaveValue(1);
    expect(screen.getByText(en.thingForm.orderNoticeHelp)).toBeInTheDocument();
    expect(screen.getByText(en.thingForm.orderMaxHelp)).toBeInTheDocument();
    // No units and no deposit: one entry of the catalogue, nothing to give back.
    expect(screen.queryByRole('spinbutton', { name: en.thingForm.unitsLabel })).toBeNull();
    expect(screen.queryByLabelText(en.addThing.depositLabel)).toBeNull();
  });

  test('sends both rules with the thing', async () => {
    const { container } = await renderAdd('STUDIO', ['ORDER_THING']);

    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Cookies' } });
    fireEvent.change(container.querySelector('#add-thing-order-notice'), {
      target: { value: '3' },
    });
    fireEvent.change(container.querySelector('#add-thing-order-max'), {
      target: { value: '24' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.common.create }));

    await waitFor(() => expect(sent('POST', /^\/api\/v1\/things\/$/)).toBeTruthy());
    expect(sent('POST', /^\/api\/v1\/things\/$/)).toMatchObject({
      headline: 'Cookies',
      order_notice_days: 3,
      order_max_quantity: 24,
    });
  });

  test.each([
    ['STALL', ['GIFT_THING', 'SELL_THING']],
    ['LIBRARY', ['LEND_THING', 'RENT_THING']],
    ['SHED', ['RESERVE_THING']],
  ])('a %s’s thing has neither, and sends neither', async (kind, verbs) => {
    await renderAdd(kind, verbs);

    expect(screen.queryByRole('spinbutton', { name: en.thingForm.orderNoticeLabel })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Chair' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.create }));

    await waitFor(() => expect(sent('POST', /^\/api\/v1\/things\/$/)).toBeTruthy());
    expect(sent('POST', /^\/api\/v1\/things\/$/)).not.toHaveProperty('order_notice_days');
  });

  test('the edit form loads them, saves them, and offers the pause', async () => {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (opts.method === 'PATCH') return Promise.resolve(respond({}));
      if (/\/things\/[^/]+\//.test(url))
        return Promise.resolve(respond({ ...CAKE, order_notice_days: 21, order_max_quantity: 1 }));
      return Promise.resolve(respond({}));
    });
    const { container } = render(
      <MemoryRouter initialEntries={['/things/CAKE01/edit']}>
        <Routes>
          <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
          <Route path="*" element={<div data-testid="navigated" />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    await screen.findByDisplayValue('Cheesecake');

    expect(screen.getByRole('spinbutton', { name: en.thingForm.orderNoticeLabel })).toHaveValue(21);
    expect(container.querySelector('#edit-thing-pause')).not.toBeNull();
    fireEvent.change(container.querySelector('#edit-thing-order-max'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await waitFor(() => expect(sent('PATCH', /CAKE01/)).toBeTruthy());
    expect(sent('PATCH', /CAKE01/)).toMatchObject({
      order_notice_days: 21,
      order_max_quantity: 6,
    });
  });
});

describe('what the thing says about ordering it', () => {
  test.each([
    [2, 4, 'Order it 2 days ahead', 'Up to 4 per order'],
    [1, 1, 'Order it 1 day ahead', 'One per order'],
    [0, 12, 'Can be ordered for the same day', 'Up to 12 per order'],
  ])('notice %i and at most %i', (notice, max, noticeLine, maxLine) => {
    render(
      <ThingInfoRows
        thing={{ ...CAKE, order_notice_days: notice, order_max_quantity: max }}
        isDateBased={false}
      />
    );

    expect(screen.getByText(noticeLine)).toBeInTheDocument();
    expect(screen.getByText(maxLine)).toBeInTheDocument();
  });

  test('a thing that is not made to order says neither', () => {
    render(<ThingInfoRows thing={{ ...CAKE, type: 'SELL_THING' }} isDateBased={false} />);

    expect(screen.queryByText(/per order/)).toBeNull();
  });
});

describe('placing an order', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  function renderRequest(thing = CAKE, { refusal, calendar = [] } = {}) {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/request\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(
          refusal ? respond(refusal.body, false, refusal.status) : respond({}, true, 201)
        );
      if (/\/calendar\//.test(url)) return Promise.resolve(respond(calendar));
      if (/\/things\/[^/]+\/(\?.*)?$/.test(url)) return Promise.resolve(respond(thing));
      return Promise.resolve(respond({}));
    });
    return render(
      <MemoryRouter initialEntries={['/studio/STUD01/things/CAKE01/request']}>
        <Routes>
          <Route path="/studio/:code/things/:thingCode/request" element={<RequestThingPage />} />
        </Routes>
      </MemoryRouter>
    );
  }

  test('sends how many, the day and the note, and says the day once it is sent', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });

    fireEvent.change(container.querySelector('#order-quantity'), { target: { value: '3' } });
    typeDate(container, 'order-day', '05/06/2026');
    fireEvent.change(container.querySelector('#order-note'), {
      target: { value: 'One without sugar' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ORDER_THING }));

    await screen.findByText(en.request.successLabel);
    expect(sent('POST', /\/request\/$/)).toEqual({
      day: '2026-06-05',
      quantity: 3,
      note: 'One without sugar',
      collection_code: 'STUD01',
    });
    expect(screen.getByText(/05\/06\/2026/)).toBeInTheDocument();
  });

  test('says the total for how many are asked for', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });

    fireEvent.change(container.querySelector('#order-quantity'), { target: { value: '3' } });

    expect(await screen.findByText('Price: 3 × €18 = €54')).toBeInTheDocument();
    // Asking for three reads the calendar again, for three: its answer lands after the price.
    await settle(apiFetch);
  });

  test('never asks for more than fit in one order', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    fireEvent.change(container.querySelector('#order-quantity'), { target: { value: '9' } });

    expect(container.querySelector('#order-quantity')).toHaveValue(4);
  });

  test.each([
    [0, 'Can be ordered for the same day'],
    [3, 'Order it 3 days ahead'],
  ])('the day picker says how far ahead, with a notice of %i', async (notice, words) => {
    renderRequest({ ...CAKE, order_notice_days: notice });
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    expect(screen.getByText(`${words} ${en.datePicker.formatHint}`)).toBeInTheDocument();
    expect(screen.queryByText(/with 0 days|0 days ahead/)).toBeNull();
  });

  test('with one per order, does not ask how many', async () => {
    const { container } = renderRequest({ ...CAKE, order_max_quantity: 1 });
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    expect(container.querySelector('#order-quantity')).toBeNull();
  });

  test('without a day the button waits, says the day is missing and sends nothing', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });

    const order = screen.getByRole('button', { name: en.thingCard.action.ORDER_THING });
    expect(order).toBeDisabled();
    expect(document.getElementById(order.getAttribute('aria-describedby'))).toHaveTextContent(
      'Missing: day.'
    );
    expect(sent('POST', /\/request\/$/)).toBeUndefined();

    // Leaving the day empty says so on the field.
    fireEvent.blur(container.querySelector('#order-day'), { relatedTarget: document.body });
    expect(await screen.findByText(en.request.orderDayRequired)).toBeInTheDocument();

    typeDate(container, 'order-day', '05/06/2026');
    expect(order).toBeEnabled();
    expect(order).not.toHaveAttribute('aria-describedby');
  });

  test('a day inside the notice is out of the picker’s range', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    typeDate(container, 'order-day', '02/06/2026');

    expect(await screen.findByText(en.request.orderDayRange)).toBeInTheDocument();
  });

  test('a day of the pause cannot be picked', async () => {
    const { container } = renderRequest(CAKE, {
      calendar: [{ start_date: '2026-06-10', end_date: '2026-06-11', status: 'ACCEPTED' }],
    });
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    // The pause comes with the calendar's answer, not with the request for it.
    await settle(apiFetch);
    expect(apiFetch.mock.calls.some(([url]) => /CAKE01\/calendar\//.test(url))).toBe(true);

    typeDate(container, 'order-day', '10/06/2026');

    expect(await screen.findByText(en.request.orderDayRange)).toBeInTheDocument();
  });

  test('a refusal is said in the reader’s language', async () => {
    const { container } = renderRequest(CAKE, {
      refusal: {
        status: 400,
        body: { error: 'Too soon.', code: 'order_too_soon', params: { days: 2 } },
      },
    });
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });

    typeDate(container, 'order-day', '05/06/2026');
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ORDER_THING }));

    expect(await screen.findByText('Order this at least 2 days ahead.')).toBeInTheDocument();
  });

  test('axe finds nothing wrong with the order form', async () => {
    const { container } = renderRequest();
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);
    vi.useRealTimers();

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('the contact phone of an order', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  const ASKING = { ...CAKE, collection_reservation_asks_phone: true };

  function renderRequest(thing, { refusal } = {}) {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/request\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(
          refusal ? respond(refusal.body, false, refusal.status) : respond({}, true, 201)
        );
      if (/\/calendar\//.test(url)) return Promise.resolve(respond([]));
      if (/\/things\/[^/]+\/(\?.*)?$/.test(url)) return Promise.resolve(respond(thing));
      return Promise.resolve(respond({}));
    });
    return render(
      <MemoryRouter initialEntries={['/studio/STUD01/things/CAKE01/request']}>
        <Routes>
          <Route path="/studio/:code/things/:thingCode/request" element={<RequestThingPage />} />
        </Routes>
      </MemoryRouter>
    );
  }

  const press = () =>
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ORDER_THING }));

  test('a studio that does not ask has no such field', async () => {
    const { container } = renderRequest(CAKE);
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    expect(container.querySelector('#order-phone')).toBeNull();
  });

  test('a studio that asks shows it, required, with why and until when', async () => {
    const { container } = renderRequest(ASKING);
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    await settle(apiFetch);

    const field = container.querySelector('#order-phone');
    expect(field).toBeRequired();
    expect(field).toHaveAttribute('type', 'tel');
    expect(field).toHaveAttribute('autocomplete', 'tel');
    expect(screen.getByText(en.request.orderPhoneHelp)).toBeInTheDocument();
  });

  test('without it the button waits and names the phone; leaving the field says so there', async () => {
    const { container } = renderRequest(ASKING);
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    typeDate(container, 'order-day', '05/06/2026');

    const order = screen.getByRole('button', { name: en.thingCard.action.ORDER_THING });
    expect(order).toBeDisabled();
    expect(document.getElementById(order.getAttribute('aria-describedby'))).toHaveTextContent(
      'Missing: phone.'
    );
    fireEvent.blur(container.querySelector('#order-phone'), { relatedTarget: document.body });

    expect(await screen.findByText(en.request.orderPhoneRequired)).toBeInTheDocument();
    expect(sent('POST', /\/request\/$/)).toBeUndefined();
  });

  test('with it, it goes in the request, trimmed', async () => {
    const { container } = renderRequest(ASKING);
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    typeDate(container, 'order-day', '05/06/2026');
    fireEvent.change(container.querySelector('#order-phone'), {
      target: { value: '  600 123 456 ' },
    });

    press();

    await screen.findByText(en.request.successLabel);
    expect(sent('POST', /\/request\/$/)).toMatchObject({
      day: '2026-06-05',
      contact_phone: '600 123 456',
    });
  });

  test('typing in the field takes the message away', async () => {
    const { container } = renderRequest(ASKING);
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    typeDate(container, 'order-day', '05/06/2026');
    fireEvent.blur(container.querySelector('#order-phone'), { relatedTarget: document.body });
    await screen.findByText(en.request.orderPhoneRequired);

    fireEvent.change(container.querySelector('#order-phone'), { target: { value: '6' } });

    expect(screen.queryByText(en.request.orderPhoneRequired)).toBeNull();
  });

  test('a refusal of the server for a missing phone is said on the field, not in a toast', async () => {
    const { container } = renderRequest(ASKING, {
      refusal: {
        status: 400,
        body: { contact_phone: ['Leave a contact phone.'], code: 'phone_required' },
      },
    });
    await screen.findByLabelText(en.request.orderDayLabel, { exact: false });
    typeDate(container, 'order-day', '05/06/2026');
    fireEvent.change(container.querySelector('#order-phone'), { target: { value: '600123456' } });

    press();

    expect(await screen.findByText(en.requestErrors.phone_required)).toBeInTheDocument();
    // The phone is where the server found fault, so it takes the focus.
    await waitFor(() => expect(container.querySelector('#order-phone')).toHaveFocus());
  });
});

describe('an accepted order in the lists', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => vi.useRealTimers());

  const order = (over = {}) => ({
    code: 'ORD001',
    status: 'ACCEPTED',
    thing_code: 'CAKE01',
    thing_headline: 'Cheesecake',
    thing_type: 'ORDER_THING',
    collection_code: 'STUD01',
    collection_kind: 'STUDIO',
    owner_name: 'Lala',
    requester_name: 'Lele',
    requester_code: 'LELE01',
    requester_email: 'lele@your-domain.test',
    start_date: '2026-06-05',
    end_date: '2026-06-06',
    quantity: 3,
    project_note: 'One without sugar',
    created: '2026-05-30T10:00:00Z',
    can_decide: true,
    ...over,
  });

  function mockList(rows) {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/cancel\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(respond({ status: 'ok' }));
      return Promise.resolve(respond({ results: rows, next: null }));
    });
  }

  const renderMine = () =>
    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>
    );
  const renderTeams = () =>
    render(
      <MemoryRouter>
        <OwnerBookingsPage />
      </MemoryRouter>
    );

  test('the requester sees how many, the day and their note', async () => {
    mockList([order()]);
    renderMine();

    expect(await screen.findAllByText('3 × Cheesecake')).not.toHaveLength(0);
    expect(screen.getAllByText('05/06/2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Your note: One without sugar').length).toBeGreaterThan(0);
  });

  test('the requester cancels it before its day, after saying yes', async () => {
    mockList([order()]);
    renderMine();
    await screen.findAllByText('3 × Cheesecake');

    fireEvent.click(
      screen.getAllByRole('button', { name: new RegExp(`^${en.myBookings.cancelOrder}: `) })[0]
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(en.order.cancelConfirmTitle)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: en.myBookings.cancelOrder }));

    expect(
      await screen.findByText(new RegExp(`^${en.myBookings.orderCancelled.split('{{thing}}')[0]}`))
    ).toBeInTheDocument();
    expect(
      apiFetch.mock.calls.some(
        ([url, o]) => url === '/api/v1/bookings/ORD001/cancel/' && o?.method === 'POST'
      )
    ).toBe(true);
  });

  test.each([
    ['its own day', '2026-06-01'],
    ['a day gone', '2026-05-28'],
  ])('nobody is offered to cancel it on %s', async (_, day) => {
    mockList([order({ start_date: day })]);
    renderMine();
    await screen.findAllByText('3 × Cheesecake');

    expect(screen.queryByRole('button', { name: en.myBookings.cancelOrder })).toBeNull();
  });

  test('the team sees the note and may cancel it too', async () => {
    mockList([order()]);
    renderTeams();
    await screen.findAllByText('3 × Cheesecake');

    expect(screen.getAllByText('Their note: One without sugar').length).toBeGreaterThan(0);
    fireEvent.click(
      screen.getAllByRole('button', { name: new RegExp(`^${en.ownerBookings.cancelOrder}: `) })[0]
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.ownerBookings.cancelOrder }));

    expect(
      await screen.findByText(
        new RegExp(`^${en.ownerBookings.orderCancelled.split('{{thing}}')[0]}`)
      )
    ).toBeInTheDocument();
  });
});

describe('the inbox about an order', () => {
  const notice = (over) => ({
    code: 'NTC001',
    created: '2026-06-01T10:00:00Z',
    ...over,
  });

  async function renderInbox(items) {
    apiFetch.mockImplementation(() => Promise.resolve(respond(items)));
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);
  }

  test('a cancellation by the team is told to the requester as theirs, with the day', async () => {
    await renderInbox([
      notice({
        type: 'ORDER_CANCELLED',
        payload: {
          thing_headline: 'Cheesecake',
          other_name: 'Lala',
          quantity: 3,
          day: '2026-06-05',
          thing_code: 'CAKE01',
          cancelled_by_team: true,
        },
      }),
    ]);

    expect(await screen.findByText(en.home.orderCancelledLabel)).toBeInTheDocument();
    expect(screen.getByText('Lala cancelled your order of 3 × Cheesecake.')).toBeInTheDocument();
    expect(screen.getByText(/05\/06\/2026/)).toBeInTheDocument();
    // And when the cancellation happened, like every notice about a request.
    expect(screen.getByText(/01\/06\/2026 \d\d:\d\d/)).toBeInTheDocument();
  });

  test('and to the team as an order', async () => {
    await renderInbox([
      notice({
        type: 'ORDER_CANCELLED',
        payload: {
          thing_headline: 'Cheesecake',
          other_name: 'Lele',
          day: '2026-06-05',
          thing_code: 'CAKE01',
          cancelled_by_team: false,
        },
      }),
    ]);

    expect(await screen.findByText('Lele cancelled an order of Cheesecake.')).toBeInTheDocument();
  });

  test('a request for an order says the day it is for', async () => {
    await renderInbox([
      notice({
        type: 'BOOKING_REQUESTED',
        payload: {
          thing_headline: 'Cheesecake',
          requester_name: 'Lele',
          quantity: 2,
          day: '2026-06-05',
          thing_code: 'CAKE01',
          booking_code: 'ORD001',
        },
      }),
    ]);

    expect(await screen.findByText(/05\/06\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/06\/06\/2026/)).toBeNull();
  });
});

describe('a studio’s menu', () => {
  const renderMenu = (kind) =>
    render(
      <MemoryRouter>
        <CollectionMenu
          code="STUD01"
          kind={kind}
          headline="Studio"
          isCurator
          hasDateThings
          downloads={{
            calendar: { download: vi.fn(), downloading: false },
            stats: { download: vi.fn(), downloading: false },
            collectionExport: { download: vi.fn(), downloading: false },
          }}
          googleCalendar={{ enabled: true, connected: false }}
        />
      </MemoryRouter>
    );

  test('offers the calendar file but not Google Calendar', async () => {
    renderMenu('STUDIO');
    fireEvent.click(screen.getByRole('button', { name: 'Collection options' }));

    expect(await screen.findByText(en.calendarExport.downloadButton)).toBeInTheDocument();
    expect(screen.queryByText(en.googleCalendar.menuConnect)).toBeNull();
  });

  test('a shed’s still offers Google Calendar', async () => {
    renderMenu('SHED');
    fireEvent.click(screen.getByRole('button', { name: 'Collection options' }));

    expect(await screen.findByText(en.googleCalendar.menuConnect)).toBeInTheDocument();
  });
});

describe('an order’s day, as words', () => {
  test('a listed order is its one day, not the day after it', () => {
    expect(
      formatBookingWhen({
        thing_type: 'ORDER_THING',
        start_date: '2026-06-05',
        end_date: '2026-06-06',
      })
    ).toBe('05/06/2026');
  });

  test('a notice about one carries the day', () => {
    expect(formatBookingWhen({ day: '2026-06-05' })).toBe('05/06/2026');
  });

  test('what was just ordered', () => {
    expect(formatRequestedWhen({ day: '2026-06-05', quantity: 2 })).toBe('05/06/2026');
  });

  test('the join door says a studio’s members order', () => {
    const t = (key) => key.split('.').reduce((node, part) => node[part], en);

    expect(
      joinActions({ allowedThingTypes: ['ORDER_THING'], mode: 'PROPRIETARY', t, locale: 'en' })
    ).toBe('order');
  });
});

describe('the button of a thing made to order', () => {
  test('opens the page where the order is placed, and accepting one hands nothing over', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { default: useThingActions } = await import('../hooks/useThingActions');
    apiFetch.mockImplementation(() => Promise.resolve(respond([])));

    const { result } = renderHook(() => useThingActions({ ...CAKE, status: 'ACTIVE' }, 'LELE01'), {
      wrapper: MemoryRouter,
    });

    expect(result.current.needsPage).toBe(true);
    expect(result.current.acceptTransfersOwnership).toBe(false);
    expect(result.current.buttonLabel).toBe(en.thingCard.action.ORDER_THING);
  });
});

describe('creating a studio', () => {
  test('has no mode to choose and is created run by its curators', async () => {
    const { default: CreateCollectionPage } = await import('../pages/CreateCollectionPage');
    apiFetch.mockImplementation((url, opts = {}) => {
      if (url === '/api/v1/collections/' && opts.method === 'POST')
        return Promise.resolve(respond({ code: 'STUD01', kind: 'STUDIO' }, true, 201));
      return Promise.resolve(respond({}));
    });
    render(
      <MemoryRouter initialEntries={['/studio/new']}>
        <Routes>
          <Route path="/studio/new" element={<CreateCollectionPage />} />
          <Route path="*" element={<div data-testid="navigated" />} />
        </Routes>
      </MemoryRouter>
    );
    const title = await screen.findByLabelText(/^Title/);

    expect(screen.queryByText(en.createCollection.modeLabel)).toBeNull();
    fireEvent.change(title, { target: { value: 'Obrador' } });
    fireEvent.click(screen.getByRole('button', { name: en.kinds.STUDIO.create }));

    await waitFor(() => expect(sent('POST', /^\/api\/v1\/collections\/$/)).toBeTruthy());
    expect(sent('POST', /^\/api\/v1\/collections\/$/)).toMatchObject({
      kind: 'STUDIO',
      mode: 'PROPRIETARY',
      allowed_thing_types: ['ORDER_THING'],
    });
  });
});
