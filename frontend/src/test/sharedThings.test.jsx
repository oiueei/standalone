import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';
import i18n from 'i18next';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';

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
import InboxNotifications from '../components/InboxNotifications';
import AssetCalendar from '../components/AssetCalendar';
import { formatBookingWhen } from '../utils/rental';
import { bookingSpan, stretchMeets } from '../utils/assetStretch';
import { settle } from './settle';
import declarePalette from './declarePalette';

/**
 * A pool's shared things: their rules on the form, booking a stretch (by days, or by
 * date-time across midnight), asking someone to give theirs up, and answering it.
 */
const respond = (data, ok = true, status = ok ? 200 : 400) => ({
  ok,
  status,
  json: () => Promise.resolve(data),
  clone() {
    return respond(data, ok, status);
  },
});

// "Now": Wednesday 6 January 2027, noon.
const NOW = new Date(2027, 0, 6, 12, 0, 0);

const VAN = {
  code: 'VAN001',
  type: 'ASSET_THING',
  headline: 'Van',
  description: '',
  fee: null,
  asset_unit: 'HOUR',
  asset_min: 60,
  asset_max: 1440,
  asset_notice_hours: 0,
  asset_horizon_days: 60,
  collection_code: 'POOL01',
  collection_kind: 'POOL',
  collection_allowed_thing_types: ['ASSET_THING'],
  available_today: true,
  next_available: '2027-01-06',
  units: 1,
};
const DRONE = {
  ...VAN,
  code: 'DRN001',
  headline: 'Drone',
  asset_unit: 'DAY',
  asset_min: 1,
  asset_max: 3,
};

const LILIS_NIGHT = {
  start_date: '2027-01-08',
  end_date: '2027-01-10',
  start_time: '18:00:00',
  end_time: '10:00:00',
  status: 'ACCEPTED',
  requester_name: 'Lili',
  displaces: null,
  pause: false,
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'LELE01');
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

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function pickOption(comboName, optionName) {
  const name = typeof comboName === 'string' ? new RegExp(`^${escaped(comboName)}`) : comboName;
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(await screen.findByRole('option', { name: optionName }));
}

describe('the form of a shared thing', () => {
  async function renderAdd() {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (url === '/api/v1/things/' && opts.method === 'POST')
        return Promise.resolve(respond({ code: 'NEW001' }));
      if (/\/collections\/[^/]+\//.test(url))
        return Promise.resolve(
          respond({
            kind: 'POOL',
            headline: 'Pool',
            mode: 'PROPRIETARY',
            allowed_thing_types: ['ASSET_THING'],
          })
        );
      return Promise.resolve(respond({}));
    });
    const view = render(
      <MemoryRouter initialEntries={['/pool/POOL01/add']}>
        <Routes>
          <Route path="/pool/:code/add" element={<AddThingPage />} />
          <Route path="*" element={<div data-testid="navigated" />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    await screen.findByLabelText(/Title/);
    return view;
  }

  test('by days, its lengths are in days and go as they are', async () => {
    await renderAdd();

    expect(screen.getByRole('radio', { name: en.thingForm.assetUnitDay })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: en.thingForm.assetMinDays })).toHaveValue(1);
    expect(screen.getByRole('spinbutton', { name: en.thingForm.assetMaxDays })).toHaveValue(3);
    expect(screen.queryByRole('spinbutton', { name: en.thingForm.unitsLabel })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Drone' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.create }));

    await waitFor(() => expect(sent('POST', /^\/api\/v1\/things\/$/)).toBeTruthy());
    expect(sent('POST', /^\/api\/v1\/things\/$/)).toMatchObject({
      asset_unit: 'DAY',
      asset_min: 1,
      asset_max: 3,
      asset_notice_hours: 0,
      asset_horizon_days: 60,
    });
  });

  test('by hours, they are asked in hours, start from the hours defaults and go in minutes', async () => {
    const { container } = await renderAdd();

    fireEvent.click(screen.getByRole('radio', { name: en.thingForm.assetUnitHour }));
    expect(screen.getByRole('spinbutton', { name: en.thingForm.assetMaxHours })).toHaveValue(24);
    fireEvent.change(container.querySelector('#add-thing-asset-min'), { target: { value: '2' } });
    fireEvent.change(container.querySelector('#add-thing-asset-notice'), {
      target: { value: '3' },
    });
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Van' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.create }));

    await waitFor(() => expect(sent('POST', /^\/api\/v1\/things\/$/)).toBeTruthy());
    expect(sent('POST', /^\/api\/v1\/things\/$/)).toMatchObject({
      asset_unit: 'HOUR',
      asset_min: 120,
      asset_max: 1440,
      asset_notice_hours: 3,
    });
  });

  test('the edit form shows a thing by hours in hours', async () => {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (opts.method === 'PATCH') return Promise.resolve(respond({}));
      if (/\/things\/[^/]+\//.test(url))
        return Promise.resolve(respond({ ...VAN, asset_min: 120, asset_max: 480 }));
      return Promise.resolve(respond({}));
    });
    render(
      <MemoryRouter initialEntries={['/things/VAN001/edit']}>
        <Routes>
          <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    await screen.findByDisplayValue('Van');

    expect(screen.getByRole('radio', { name: en.thingForm.assetUnitHour })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: en.thingForm.assetMinHours })).toHaveValue(2);
    expect(screen.getByRole('spinbutton', { name: en.thingForm.assetMaxHours })).toHaveValue(8);
  });
});

describe('booking a shared thing', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  function renderRequest(thing, { calendar = [], response = { status: 'ACCEPTED' } } = {}) {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/request\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(respond({ booking_code: 'BKG001', ...response }, true, 201));
      if (/\/calendar\//.test(url)) return Promise.resolve(respond(calendar));
      if (/\/things\/[^/]+\/(\?.*)?$/.test(url)) return Promise.resolve(respond(thing));
      return Promise.resolve(respond({}));
    });
    return render(
      <MemoryRouter initialEntries={[`/pool/POOL01/things/${thing.code}/request`]}>
        <Routes>
          <Route path="/pool/:code/things/:thingCode/request" element={<RequestThingPage />} />
        </Routes>
      </MemoryRouter>
    );
  }

  async function chooseNight(container) {
    typeDate(container, 'asset-start-date', '08/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '18:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '10:00');
  }

  test('whoever runs the pool books on the same page, not sent away for managing it', async () => {
    const { container } = renderRequest({ ...DRONE, can_manage: true, owner: 'ABC123' });
    await screen.findByLabelText(en.request.assetFirstDayLabel, {
      exact: false,
      selector: 'input',
    });

    typeDate(container, 'asset-start-date', '10/01/2027');
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));

    await screen.findByText(en.reservation.successLabel);
    expect(sent('POST', /\/request\/$/)).toMatchObject({ start: '2027-01-10' });
  });

  test('by days, Book waits and names the first day until it is typed', async () => {
    const { container } = renderRequest(DRONE);
    await screen.findByLabelText(en.request.assetFirstDayLabel, {
      exact: false,
      selector: 'input',
    });

    const book = screen.getByRole('button', { name: en.thingCard.action.ASSET_THING });
    expect(book).toBeDisabled();
    expect(document.getElementById(book.getAttribute('aria-describedby'))).toHaveTextContent(
      'Missing: first day.'
    );

    typeDate(container, 'asset-start-date', '10/01/2027');

    expect(book).toBeEnabled();
    expect(document.getElementById('request-wait')).toBeNull();
  });

  test('a free stretch says it is reserved, not that the people who run it will get back', async () => {
    const { container } = renderRequest(DRONE);
    await screen.findByLabelText(en.request.assetFirstDayLabel, {
      exact: false,
      selector: 'input',
    });

    typeDate(container, 'asset-start-date', '10/01/2027');
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));

    expect(await screen.findByText(en.reservation.successLabel)).toBeInTheDocument();
    expect(screen.getByText(en.reservation.successMessage)).toBeInTheDocument();
    expect(screen.queryByText(en.request.successLabel)).toBeNull();
    expect(screen.queryByText(/they'll get back to you/)).toBeNull();
  });

  test('what the success says is what was true when it was sent, not what the calendar says later', async () => {
    // The calendar answers only after the press: the stretch then meets someone's booking, which
    // must not turn the «Reserved» already shown into «sent to Lili».
    let answerCalendar;
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/request\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(respond({ booking_code: 'BKG001', status: 'ACCEPTED' }, true, 201));
      if (/\/calendar\//.test(url))
        return new Promise((resolve) => {
          answerCalendar = () =>
            resolve(
              respond([
                {
                  ...LILIS_NIGHT,
                  start_date: '2027-01-10',
                  end_date: '2027-01-11',
                  start_time: null,
                  end_time: null,
                },
              ])
            );
        });
      if (/\/things\/[^/]+\/(\?.*)?$/.test(url)) return Promise.resolve(respond(DRONE));
      return Promise.resolve(respond({}));
    });
    const { container } = render(
      <MemoryRouter initialEntries={['/pool/POOL01/things/DRN001/request']}>
        <Routes>
          <Route path="/pool/:code/things/:thingCode/request" element={<RequestThingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByLabelText(en.request.assetFirstDayLabel, {
      exact: false,
      selector: 'input',
    });
    typeDate(container, 'asset-start-date', '10/01/2027');
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));
    await screen.findByText(en.reservation.successLabel);

    await act(async () => answerCalendar());

    expect(screen.getByText(en.reservation.successLabel)).toBeInTheDocument();
    expect(screen.queryByText(en.request.successLabel)).toBeNull();
  });

  test('by days: the first day and how many make the stretch sent', async () => {
    const { container } = renderRequest(DRONE);
    await screen.findByLabelText(en.request.assetFirstDayLabel, {
      exact: false,
      selector: 'input',
    });

    typeDate(container, 'asset-start-date', '10/01/2027');
    fireEvent.change(container.querySelector('#asset-days'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));

    await screen.findByText(en.reservation.successLabel);
    expect(sent('POST', /\/request\/$/)).toEqual({
      start: '2027-01-10',
      end: '2027-01-12',
      note: '',
      collection_code: 'POOL01',
    });
  });

  test('by hours, the two time pickers ask in the page’s language, not in HDS’s English', async () => {
    i18n.addResourceBundle('es', 'translation', es, true, true);
    await i18n.changeLanguage('es');
    const view = renderRequest(VAN);
    try {
      await screen.findByLabelText(es.request.assetStartLabel, { exact: false });

      expect(screen.getAllByText(es.reservation.startTimePlaceholder)).toHaveLength(2);
      expect(screen.queryByText('Choose one')).toBeNull();
    } finally {
      // Nothing mounted while the language goes back, or the page re-renders outside act.
      view.unmount();
      await i18n.changeLanguage('en');
    }
  });

  test('by hours: from a Friday evening to the Saturday morning, and how long it lasts', async () => {
    const { container } = renderRequest(VAN);
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });

    await chooseNight(container);

    expect(screen.getByText('16 h')).toHaveClass('text-muted', 'text-muted--flush');
    expect(screen.getByText('16 h')).not.toHaveAttribute('style');
    fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));
    await screen.findByText(en.reservation.successLabel);
    expect(sent('POST', /\/request\/$/)).toMatchObject({
      start: '2027-01-08T18:00',
      end: '2027-01-09T10:00',
    });
  });

  describe('by hours, a Book press with a part of the stretch missing', () => {
    // Nothing to press: Book waits and names the part that is missing, above itself.
    const pressBook = async (missing) => {
      const book = screen.getByRole('button', { name: en.thingCard.action.ASSET_THING });
      expect(book).toBeDisabled();
      expect(document.getElementById(book.getAttribute('aria-describedby'))).toHaveTextContent(
        `Missing: ${{ startTime: 'start time', endDate: 'end day', endTime: 'end time' }[missing]}.`
      );
      // Leaving a field says, on every required one still empty, that it is needed.
      fireEvent.blur(document.getElementById('asset-start-date'), { relatedTarget: document.body });
      await settle(apiFetch);
    };
    const fieldOf = (container, part) =>
      ({
        startTime: () => container.querySelector('#asset-start-time'),
        // The day's error is the one its input is described by.
        endDate: () => {
          const ids = container.querySelector('#asset-end-date').getAttribute('aria-describedby');
          return ids
            .split(' ')
            .map((id) => document.getElementById(id))
            .find((el) => el?.textContent === en.request.endRequired);
        },
        endTime: () => container.querySelector('#asset-end-time'),
      })[part]();
    const fill = {
      startTime: () => pickOption(en.request.assetStartTimeLabel, '18:00'),
      endDate: (container) => typeDate(container, 'asset-end-date', '09/01/2027'),
      endTime: () => pickOption(en.request.assetEndTimeLabel, '10:00'),
    };

    test.each([
      ['the start time', 'startTime', en.request.assetTimeRequired],
      ['the end day', 'endDate', en.request.endRequired],
      ['the end time', 'endTime', en.request.assetTimeRequired],
    ])(
      'without %s says so in its field, sends nothing, and sends once it is there',
      async (_name, missing, error) => {
        const { container } = renderRequest(VAN);
        await screen.findByLabelText(en.request.assetStartLabel, { exact: false });
        await settle(apiFetch);
        typeDate(container, 'asset-start-date', '08/01/2027');
        for (const [part, choose] of Object.entries(fill)) {
          if (part !== missing) await choose(container);
        }
        await settle(apiFetch);

        await pressBook(missing);

        // Said once on the page, inside the field left empty (HDS's Select also reads it
        // out through its own live region, which is not on screen).
        await screen.findAllByText(error);
        const shown = screen.getAllByText(error).filter((el) => !el.closest('[aria-live]'));
        expect(shown).toHaveLength(1);
        const field = fieldOf(container, missing);
        expect(field === shown[0] || field.contains(shown[0])).toBe(true);
        expect(sent('POST', /\/request\/$/)).toBeUndefined();
        vi.useRealTimers();
        // hds-react 6.0.9's Select: once an option is picked and the list closes without
        // going through its blur handler (here, the page repainting with the errors),
        // the button keeps `aria-activedescendant` pointing at `…-option-0`, which left
        // the DOM with the list. To reproduce: render a controlled <Select> on its own,
        // click it, click an option, then click a button whose handler sets state; axe
        // then reports `aria-valid-attr-value`. It happens with constant `texts`,
        // `options` and `value` and a memoised `onChange` too, so it is not how this form
        // passes them: HDS keeps the active descendant in its own metadata and clears it
        // only on blur (lib/useSelectStorage-*.js). That one rule is off here until HDS
        // fixes it; the rest of axe runs.
        let found;
        await act(async () => {
          found = await axe(container, { rules: { 'aria-valid-attr-value': { enabled: false } } });
        });
        expect(found).toHaveNoViolations();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);

        await fill[missing](container);
        expect(screen.queryByText(error)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));
        await screen.findByText(en.reservation.successLabel);
        expect(sent('POST', /\/request\/$/)).toMatchObject({
          start: '2027-01-08T18:00',
          end: '2027-01-09T10:00',
        });
      }
    );
  });

  test('a stretch over one booking says whose, and asks them to give it up', async () => {
    const { container } = renderRequest(VAN, {
      calendar: [LILIS_NIGHT],
      response: { status: 'PENDING' },
    });
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([url]) => /VAN001\/calendar\//.test(url))).toBe(true)
    );

    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '08:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');

    expect(
      screen.getByText(
        /This stretch overlaps Lili's booking \(08\/01\/2027 18:00 → 09\/01\/2027 10:00\)/
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.request.assetAskCede }));
    expect(await screen.findByText(/We've asked Lili to give it to you/)).toBeInTheDocument();
  });

  test('the overlap notice stands before the note, in a live region that was there from the start', async () => {
    const { container } = renderRequest(VAN, {
      calendar: [LILIS_NIGHT],
      response: { status: 'PENDING' },
    });
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([url]) => /VAN001\/calendar\//.test(url))).toBe(true)
    );
    const note = container.querySelector('#asset-note');
    const region = note.closest('.summary-grid').querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region).toBeEmptyDOMElement();
    expect(region.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '08:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');

    const notice = await screen.findByText(/This stretch overlaps Lili's booking/);
    expect(region).toContainElement(notice);
    expect(container.querySelectorAll('[role="status"]')).toContain(region);
  });

  test('axe finds nothing wrong with the form, the overlap notice on it', async () => {
    const { container } = renderRequest(VAN, { calendar: [LILIS_NIGHT] });
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([url]) => /VAN001\/calendar\//.test(url))).toBe(true)
    );
    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '08:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');
    await screen.findByRole('button', { name: en.request.assetAskCede });

    vi.useRealTimers();
    expect(await axe(container)).toHaveNoViolations();
  });

  test('a stretch that only touches it is free', async () => {
    const { container } = renderRequest(VAN, { calendar: [LILIS_NIGHT] });
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });

    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '10:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');

    expect(screen.queryByText(en.request.assetOverlapLabel)).toBeNull();
    expect(
      screen.getByRole('button', { name: en.thingCard.action.ASSET_THING })
    ).toBeInTheDocument();
  });

  test('over two bookings it says so and asks nobody', async () => {
    const { container } = renderRequest(VAN, {
      calendar: [
        LILIS_NIGHT,
        {
          ...LILIS_NIGHT,
          start_date: '2027-01-09',
          end_date: '2027-01-10',
          start_time: '11:00:00',
          end_time: '13:00:00',
          requester_name: 'Lolo',
        },
      ],
    });
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });

    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '08:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');

    expect(screen.getByText(en.requestErrors.asset_overlaps_many)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.request.assetAskCede })).toBeNull();
  });
});

describe('a stretch the reader cannot ask for', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function chooseSaturdayMorning(calendar) {
    apiFetch.mockImplementation((url) => {
      if (/\/calendar\//.test(url)) return Promise.resolve(respond(calendar));
      if (/\/things\/[^/]+\/(\?.*)?$/.test(url)) return Promise.resolve(respond(VAN));
      return Promise.resolve(respond({}));
    });
    const { container } = render(
      <MemoryRouter initialEntries={['/pool/POOL01/things/VAN001/request']}>
        <Routes>
          <Route path="/pool/:code/things/:thingCode/request" element={<RequestThingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByLabelText(en.request.assetStartLabel, { exact: false });
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([url]) => /VAN001\/calendar\//.test(url))).toBe(true)
    );
    typeDate(container, 'asset-start-date', '09/01/2027');
    await pickOption(en.request.assetStartTimeLabel, '08:00');
    typeDate(container, 'asset-end-date', '09/01/2027');
    await pickOption(en.request.assetEndTimeLabel, '12:00');
  }

  test('over the reader’s own booking it says so and does not offer to ask', async () => {
    await chooseSaturdayMorning([{ ...LILIS_NIGHT, requester_name: 'Lele', mine: true }]);

    expect(screen.getByText(en.requestErrors.asset_own_overlap)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.request.assetAskCede })).toBeNull();
    expect(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING })).toBeDisabled();
  });

  test('over a request waiting for an answer it says so, and waits', async () => {
    await chooseSaturdayMorning([
      LILIS_NIGHT,
      {
        ...LILIS_NIGHT,
        start_date: '2027-01-09',
        end_date: '2027-01-10',
        start_time: '07:00:00',
        end_time: '09:00:00',
        status: 'PENDING',
        requester_name: 'Lolo',
        displaces: 'HELD01',
      },
    ]);

    expect(screen.getByText(en.requestErrors.asset_cede_pending)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.request.assetAskCede })).toBeNull();
    expect(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING })).toBeDisabled();
  });
});

describe('the members’ calendar, for whoever runs the group too', () => {
  test('is asked for as the members see it', async () => {
    apiFetch.mockImplementation(() => Promise.resolve(respond([])));
    render(<AssetCalendar thing={VAN} />);

    await screen.findByText(en.assetCalendar.empty);
    expect(apiFetch).toHaveBeenCalledWith('/api/v1/things/VAN001/calendar/?for=request');
  });
});

describe('answering a request to give up a booking', () => {
  test('from the inbox: giving it up posts the answer and the notice goes', async () => {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/cede\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(respond({ status: 'ok', outcome: 'ceded' }));
      return Promise.resolve(
        respond([
          {
            code: 'NTC001',
            created: '2027-01-06T10:00:00Z',
            type: 'CEDE_REQUESTED',
            payload: {
              thing_headline: 'Van',
              requester_name: 'Lele',
              booking_code: 'ASK001',
              thing_code: 'VAN001',
              start_date: '2027-01-09',
              end_date: '2027-01-10',
              start_time: '08:00',
              end_time: '12:00',
            },
          },
        ])
      );
    });
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);

    expect(
      await screen.findByText(/Lele asks you to give them your booking of Van/)
    ).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: en.cede.give });
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.cede.give }));

    await waitFor(() => expect(screen.queryByText(/Lele asks you/)).toBeNull());
    expect(
      apiFetch.mock.calls.some(
        ([url, o]) => url === '/api/v1/bookings/ASK001/cede/' && o?.method === 'POST'
      )
    ).toBe(true);
  });

  describe('giving it up asks first, keeping it does not', () => {
    const posts = () => apiFetch.mock.calls.filter(([, o]) => o?.method === 'POST');
    const ASKED = (over = {}) => ({
      code: 'NTC001',
      created: '2027-01-06T10:00:00Z',
      type: 'CEDE_REQUESTED',
      payload: {
        thing_headline: 'Van',
        requester_name: 'Lele',
        booking_code: 'ASK001',
        thing_code: 'VAN001',
        start_date: '2027-01-09',
        end_date: '2027-01-10',
        start_time: '08:00',
        end_time: '12:00',
        ...over,
      },
    });
    const renderInbox = async (notice) => {
      apiFetch.mockImplementation((url, opts = {}) =>
        Promise.resolve(
          opts.method === 'POST'
            ? respond({ status: 'ok', outcome: /\/cede\/$/.test(url) ? 'ceded' : 'kept' })
            : respond([notice])
        )
      );
      render(
        <MemoryRouter>
          <InboxNotifications />
        </MemoryRouter>
      );
      await settle(apiFetch);
      return screen.findByRole('button', { name: en.cede.give });
    };

    test('in the inbox, one press on Give it up sends nothing and says what it does', async () => {
      const trigger = await renderInbox(ASKED());

      fireEvent.click(trigger);

      expect(screen.getByText(en.cede.confirmTitle)).toBeInTheDocument();
      expect(
        screen.getByText("Your whole booking is cancelled and goes to Lele. It can't be undone.")
      ).toBeInTheDocument();
      expect(posts()).toHaveLength(0);
    });

    test('in the inbox, whoever asks with no name is a member', async () => {
      fireEvent.click(await renderInbox(ASKED({ requester_name: '' })));

      expect(
        screen.getByText(
          "Your whole booking is cancelled and goes to a member. It can't be undone."
        )
      ).toBeInTheDocument();
    });

    test('in the inbox, Cancel closes the dialog and sends nothing', async () => {
      const trigger = await renderInbox(ASKED());
      fireEvent.click(trigger);

      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: en.common.cancel })
      );

      expect(screen.queryByText(en.cede.confirmTitle)).toBeNull();
      expect(posts()).toHaveLength(0);
    });

    test('the two buttons are one under the other, each the whole width of the notice', async () => {
      const trigger = await renderInbox(ASKED());
      const keep = screen.getByRole('button', { name: en.cede.keep });
      const wide = (el) => [...el.classList].some((name) => /fullWidth/i.test(name));

      expect(trigger.parentElement).toHaveClass('button-stack');
      expect(keep.parentElement).toBe(trigger.parentElement);
      expect(wide(trigger)).toBe(true);
      expect(wide(keep)).toBe(true);
    });

    test('in the inbox, Keep it still answers at the first press', async () => {
      await renderInbox(ASKED());

      fireEvent.click(screen.getByRole('button', { name: en.cede.keep }));

      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(posts()[0][0]).toBe('/api/v1/bookings/ASK001/keep/');
      expect(screen.queryByText(en.cede.confirmTitle)).toBeNull();
    });
  });

  describe('from the inbox, when the answer does not go through', () => {
    const CEDE_NOTICE = {
      code: 'NTC001',
      created: '2027-01-06T10:00:00Z',
      type: 'CEDE_REQUESTED',
      payload: {
        thing_headline: 'Van',
        requester_name: 'Lele',
        booking_code: 'ASK001',
        thing_code: 'VAN001',
        start_date: '2027-01-09',
        end_date: '2027-01-10',
        start_time: '08:00',
        end_time: '12:00',
      },
    };
    // `answer` is what the POST gets: a response, or an error it rejects with.
    const renderInbox = async (answer, onNetworkError) => {
      const answers = Array.isArray(answer) ? [...answer] : null;
      apiFetch.mockImplementation((url, opts = {}) => {
        if (opts.method === 'POST') {
          const next = answers ? answers.shift() : answer;
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        }
        return Promise.resolve(respond([CEDE_NOTICE]));
      });
      render(
        <MemoryRouter>
          <InboxNotifications onNetworkError={onNetworkError} />
        </MemoryRouter>
      );
      await settle(apiFetch);
      await screen.findByText(/Lele asks you/);
    };
    const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

    test('a refusal is said under the buttons and the notice stays', async () => {
      await renderInbox(
        respond(
          { error: 'Only whoever holds the booking can answer.', code: 'cede_forbidden' },
          false,
          403
        )
      );

      press(en.cede.keep);

      expect(await screen.findByRole('alert')).toHaveTextContent(en.requestErrors.cede_forbidden);
      expect(screen.getByText(/Lele asks you/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: en.cede.give })).toBeEnabled();
    });

    test('a refusal with no words of its own says that something went wrong', async () => {
      await renderInbox(respond({ detail: 'Server error' }, false, 500));

      press(en.cede.keep);

      expect(await screen.findByRole('alert')).toHaveTextContent(en.common.error);
      expect(screen.getByText(/Lele asks you/)).toBeInTheDocument();
    });

    test('already answered or expired: the notice goes, its outcome comes in its own', async () => {
      await renderInbox(
        respond(
          { error: 'This request has already been answered.', code: 'cede_not_pending' },
          false,
          400
        )
      );

      press(en.cede.keep);

      await waitFor(() => expect(screen.queryByText(/Lele asks you/)).toBeNull());
      expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a dropped connection goes to the page’s channel and the notice stays', async () => {
      const onNetworkError = vi.fn();
      const cause = new TypeError('Failed to fetch');
      await renderInbox(cause, onNetworkError);

      press(en.cede.keep);

      await waitFor(() => expect(onNetworkError).toHaveBeenCalledWith(cause));
      expect(screen.getByText(/Lele asks you/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    test('pressing again clears what the last press said', async () => {
      await renderInbox([
        respond({ detail: 'Server error' }, false, 500),
        new TypeError('Failed to fetch'),
      ]);

      press(en.cede.keep);
      await screen.findByRole('alert');
      press(en.cede.keep);

      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(screen.getByText(/Lele asks you/)).toBeInTheDocument();
    });
  });

  test('the asker hears the holder kept it', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond([
          {
            code: 'NTC002',
            created: '2027-01-06T10:00:00Z',
            type: 'CEDE_ANSWERED',
            payload: {
              thing_headline: 'Van',
              holder_name: 'Lili',
              outcome: 'kept',
              thing_code: 'VAN001',
            },
          },
        ])
      )
    );
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);

    expect(await screen.findByText(en.home.cedeAnswered.keptLabel)).toBeInTheDocument();
    expect(screen.getByText(/Lili is keeping their booking of Van/)).toBeInTheDocument();
  });

  test('the asker hears the stretch is theirs once the holder cancelled', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond([
          {
            code: 'NTC003',
            created: '2027-01-06T10:00:00Z',
            type: 'CEDE_ANSWERED',
            payload: {
              thing_headline: 'Van',
              holder_name: 'Lili',
              outcome: 'freed',
              thing_code: 'VAN001',
            },
          },
        ])
      )
    );
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);

    expect(await screen.findByText(en.home.cedeAnswered.freedLabel)).toBeInTheDocument();
    expect(
      screen.getByText(/Lili's booking of Van was cancelled: the stretch you asked for is yours\./)
    ).toBeInTheDocument();
  });

  test.each([
    ['ASSET_BOOKED', { requester_name: 'Lele' }, en.home.assetBookedLabel, /Lele has booked Van\./],
    [
      'ASSET_FREED',
      { other_name: 'Lele' },
      en.home.assetFreedLabel,
      /Lele cancelled a booking of Van: that stretch is free again\./,
    ],
  ])(
    'the group hears of a %s with the stretch and a link to the thing',
    async (type, who, label, body) => {
      apiFetch.mockImplementation(() =>
        Promise.resolve(
          respond([
            {
              code: 'NTC003',
              created: '2027-01-06T10:00:00Z',
              type,
              payload: {
                thing_headline: 'Van',
                thing_code: 'VAN001',
                collection_code: 'POOL01',
                collection_kind: 'POOL',
                start_date: '2027-01-08',
                end_date: '2027-01-09',
                start_time: '10:00',
                end_time: '12:00',
                ...who,
              },
            },
          ])
        )
      );
      render(
        <MemoryRouter>
          <InboxNotifications />
        </MemoryRouter>
      );
      await settle(apiFetch);

      expect(await screen.findByText(label)).toBeInTheDocument();
      expect(screen.getByText(body)).toBeInTheDocument();
      expect(screen.getByText(/Reserved for: .*08\/01\/2027/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: en.home.viewThing })).toHaveAttribute(
        'href',
        '/pool/POOL01/things/VAN001'
      );
    }
  );

  const row = (over) => ({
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
    cede_request: null,
    displaces: null,
    ...over,
  });

  test('from my bookings: the holder sees who asks and keeps it', async () => {
    apiFetch.mockImplementation((url, opts = {}) => {
      if (/\/keep\/$/.test(url) && opts.method === 'POST')
        return Promise.resolve(respond({ status: 'ok', outcome: 'kept' }));
      return Promise.resolve(
        respond({
          results: [
            row({
              cede_request: {
                code: 'ASK001',
                requester_name: 'Lele',
                start_date: '2027-03-09',
                end_date: '2027-03-10',
                start_time: '08:00:00',
                end_time: '12:00:00',
                note: 'Moving house',
              },
            }),
          ],
          next: null,
        })
      );
    });
    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>
    );

    expect(
      (
        await screen.findAllByText(
          /Lele asks you to give them this booking for 09\/03\/2027, 08:00–12:00/
        )
      ).length
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: en.cede.keep })[0]);

    expect(
      await screen.findByText(new RegExp(`^${en.myBookings.kept.split('{{thing}}')[0]}`))
    ).toBeInTheDocument();
    expect(
      apiFetch.mock.calls.some(
        ([url, o]) => url === '/api/v1/bookings/ASK001/keep/' && o?.method === 'POST'
      )
    ).toBe(true);
  });

  describe('from my bookings, giving it up asks first', () => {
    const posts = () => apiFetch.mock.calls.filter(([, o]) => o?.method === 'POST');
    const asked = (code, requester_name) => ({
      code,
      requester_name,
      start_date: '2027-03-09',
      end_date: '2027-03-10',
      start_time: '08:00:00',
      end_time: '12:00:00',
      note: '',
    });
    const renderMine = async () => {
      apiFetch.mockImplementation((url, opts = {}) => {
        if (opts.method === 'POST')
          return Promise.resolve(
            respond({ status: 'ok', outcome: /\/cede\/$/.test(url) ? 'ceded' : 'kept' })
          );
        return Promise.resolve(
          respond({
            results: [
              row({ cede_request: asked('ASK001', 'Lele') }),
              row({
                code: 'HELD02',
                thing_code: 'DRN001',
                thing_headline: 'Drone',
                cede_request: asked('ASK002', 'Lulu'),
              }),
            ],
            next: null,
          })
        );
      });
      render(
        <MemoryRouter>
          <MyBookingsPage />
        </MemoryRouter>
      );
      await screen.findAllByRole('button', { name: en.cede.give });
      return screen.getAllByRole('button', { name: en.cede.give });
    };

    test('one press sends nothing and says to whom the booking goes', async () => {
      const [first] = await renderMine();

      fireEvent.click(first);

      expect(screen.getByText(en.cede.confirmTitle)).toBeInTheDocument();
      expect(
        screen.getByText("Your whole booking is cancelled and goes to Lele. It can't be undone.")
      ).toBeInTheDocument();
      expect(posts()).toHaveLength(0);
    });

    test('Escape closes the dialog and the focus goes back to the button that opened it', async () => {
      const [, second] = await renderMine();
      second.focus();
      fireEvent.click(second);
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(screen.getByText(/goes to Lulu/)).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(second).toHaveFocus();
    });

    test('confirming gives it up: the answer goes to that request and the row says so', async () => {
      const [first] = await renderMine();
      fireEvent.click(first);

      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: en.cede.give })
      );

      expect(
        await screen.findByText(new RegExp(`^${en.myBookings.ceded.split('{{thing}}')[0]}`))
      ).toBeInTheDocument();
      expect(posts().map(([url]) => url)).toEqual(['/api/v1/bookings/ASK001/cede/']);
      expect(screen.queryByText(en.cede.confirmTitle)).toBeNull();
    });

    test('answering takes the buttons away, and the focus goes to the thing of that row', async () => {
      const [first] = await renderMine();
      act(() => first.focus());
      fireEvent.click(first);

      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: en.cede.give })
      );

      await screen.findByText(new RegExp(`^${en.myBookings.ceded.split('{{thing}}')[0]}`));
      await waitFor(() => expect(document.getElementById('booking-link-HELD01')).toHaveFocus());
    });

    test('Keep it still answers at the first press', async () => {
      await renderMine();

      fireEvent.click(screen.getAllByRole('button', { name: en.cede.keep })[1]);

      expect(
        await screen.findByText(new RegExp(`^${en.myBookings.kept.split('{{thing}}')[0]}`))
      ).toBeInTheDocument();
      expect(posts().map(([url]) => url)).toEqual(['/api/v1/bookings/ASK002/keep/']);
    });
  });

  test('and the asker, whose booking they asked for', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond({
          results: [
            row({
              code: 'ASK001',
              status: 'PENDING',
              displaces: { code: 'HELD01', holder_name: 'Lili' },
            }),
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

    expect(
      (await screen.findAllByText("You've asked Lili to give you their booking.")).length
    ).toBeGreaterThan(0);
  });

  test('the team is offered neither to accept nor to decline it', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond({
          results: [
            row({
              code: 'ASK001',
              status: 'PENDING',
              requester_name: 'Lele',
              requester_code: 'LELE01',
              can_decide: true,
            }),
          ],
          next: null,
        })
      )
    );
    render(
      <MemoryRouter>
        <OwnerBookingsPage />
      </MemoryRouter>
    );
    await screen.findAllByText('Van');

    expect(screen.queryByRole('button', { name: en.ownerBookings.acceptTooltip })).toBeNull();
    expect(screen.queryByRole('button', { name: en.ownerBookings.rejectTooltip })).toBeNull();
  });
});

describe('the members’ calendar of a shared thing', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  test('names who holds each coming stretch, marks a request and the pause, and drops what is past', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond([
          {
            ...LILIS_NIGHT,
            start_date: '2027-01-01',
            end_date: '2027-01-02',
            start_time: null,
            end_time: null,
            requester_name: 'Lolo',
          },
          LILIS_NIGHT,
          {
            ...LILIS_NIGHT,
            start_date: '2027-01-09',
            end_date: '2027-01-10',
            start_time: '08:00:00',
            end_time: '12:00:00',
            status: 'PENDING',
            requester_name: 'Lele',
            displaces: 'HELD01',
          },
          {
            start_date: '2027-01-20',
            end_date: '2027-01-21',
            start_time: null,
            end_time: null,
            status: 'ACCEPTED',
            requester_name: null,
            displaces: null,
            pause: true,
          },
        ])
      )
    );
    render(<AssetCalendar thing={VAN} />);

    const list = await screen.findByRole('list');
    const items = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      'Lili · 08/01/2027 18:00 → 09/01/2027 10:00',
      'Lele asks for 09/01/2027 08:00 → 09/01/2027 12:00, waiting for an answer',
      'Paused · 20/01/2027',
    ]);
  });

  test('lists the stretches by when they start, and a member with no name as a member', async () => {
    // As the server serves them (`BookingPeriodMemberCalendarSerializer`): out of order,
    // a nameless member's name an empty string, the pause with none.
    const row = (fields) => ({
      start_time: null,
      end_time: null,
      status: 'ACCEPTED',
      requester_name: 'Lili',
      displaces: null,
      pause: false,
      mine: false,
      ...fields,
    });
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond([
          row({
            start_date: '2027-01-20',
            end_date: '2027-01-22',
            requester_name: null,
            pause: true,
          }),
          row({ start_date: '2027-01-12', end_date: '2027-01-13', requester_name: '' }),
          row({
            start_date: '2027-01-07',
            end_date: '2027-01-08',
            start_time: '09:00:00',
            end_time: '11:00:00',
          }),
        ])
      )
    );
    render(<AssetCalendar thing={VAN} />);

    const list = await screen.findByRole('list');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual([
      'Lili · 07/01/2027 09:00 → 07/01/2027 11:00',
      `${en.common.aMember} · 12/01/2027`,
      'Paused · 20/01/2027 — 21/01/2027',
    ]);
  });
});

describe('a stretch, as the server reads it', () => {
  test('one with hours ends on the day before its end_date', () => {
    expect(bookingSpan(LILIS_NIGHT)).toEqual([
      new Date(2027, 0, 8, 18, 0),
      new Date(2027, 0, 9, 10, 0),
    ]);
  });

  test('what a stretch meets: held bookings, not waiting requests, and the pause apart', () => {
    const asked = [new Date(2027, 0, 9, 8), new Date(2027, 0, 9, 12)];
    const meets = stretchMeets(asked, [
      LILIS_NIGHT,
      { ...LILIS_NIGHT, status: 'PENDING', displaces: 'X' },
      { start_date: '2027-01-09', end_date: '2027-01-10', status: 'ACCEPTED', pause: true },
    ]);

    expect(meets.held).toEqual([LILIS_NIGHT]);
    expect(meets.paused).toBe(true);
  });

  test('a list row across midnight names both days', () => {
    expect(formatBookingWhen({ ...LILIS_NIGHT, thing_type: 'ASSET_THING' })).toBe(
      '08/01/2027 18:00 — 09/01/2027 10:00'
    );
  });

  test('a shed’s slot still reads on its own day', () => {
    expect(
      formatBookingWhen({
        thing_type: 'RESERVE_THING',
        start_date: '2027-01-08',
        end_date: '2027-01-09',
        start_time: '10:00:00',
        end_time: '13:00:00',
      })
    ).toBe('08/01/2027, 10:00–13:00');
  });
});

describe('the use of a pool’s shared things', () => {
  const STATS = {
    months: [
      {
        month: '2026-12',
        things: [
          {
            code: 'VAN001',
            headline: 'Van',
            unit: 'HOUR',
            occupancy: 12.5,
            usage: [
              { code: 'LELE01', name: 'Lele', amount: 30 },
              { code: 'LILI01', name: null, amount: 1 },
            ],
          },
          { code: 'DRN001', headline: 'Drone', unit: 'DAY', occupancy: 0, usage: [] },
        ],
      },
    ],
  };

  async function renderStats(response) {
    const { default: AssetStatsPage } = await import('../pages/AssetStatsPage');
    apiFetch.mockImplementation(() => Promise.resolve(response));
    render(
      <MemoryRouter initialEntries={['/pool/POOL01/stats']}>
        <Routes>
          <Route path="/pool/:code/stats" element={<AssetStatsPage />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
  }

  test('each month, each thing: how full it was and who used it, in its unit', async () => {
    await renderStats(respond(STATS));

    expect(await screen.findByRole('heading', { name: /December 2026/ })).toBeInTheDocument();
    expect(screen.getByText('Booked 12.5% of the month')).toBeInTheDocument();
    expect(screen.getAllByText('30 h').length).toBeGreaterThan(0);
    expect(screen.getAllByText(en.common.aMember).length).toBeGreaterThan(0);
    expect(screen.getByText(en.assetStats.nobody)).toBeInTheDocument();
    // No total across things: they are in different units.
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Van',
      'Drone',
    ]);
    expect(
      apiFetch.mock.calls.some(([url]) => url === '/api/v1/collections/POOL01/asset-stats/')
    ).toBe(true);
  });

  test('axe finds nothing wrong with the figures', async () => {
    await renderStats(respond(STATS));
    await screen.findByRole('heading', { name: /December 2026/ });

    // The page renders without the app's layout here, so there is no <main> to hold it:
    // the landmark rule is the layout's, as in a11yInteractive.test.jsx.
    expect(
      await axe(document.body, { rules: { region: { enabled: false } } })
    ).toHaveNoViolations();
  });

  test('a reader the server refuses is told so', async () => {
    await renderStats(respond({ code: 'not_a_member' }, false, 403));

    expect(await screen.findByText(en.assetStats.refused)).toBeInTheDocument();
  });
});

describe('the way to the figures', () => {
  test.each([
    ['POOL', true],
    ['SHED', false],
  ])('a %s’s menu offers them: %s', async (kind, offered) => {
    const { default: CollectionMenu } = await import('../components/CollectionMenu');
    const download = { download: vi.fn(), downloading: false };
    render(
      <MemoryRouter>
        <CollectionMenu
          code="POOL01"
          kind={kind}
          headline="Group"
          isCurator={false}
          downloads={{ calendar: download, stats: download, collectionExport: download }}
        />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Collection options' }));

    const link = screen.queryByRole('link', { name: en.assetStats.menuEntry });
    expect(!!link).toBe(offered);
    if (offered) expect(link).toHaveAttribute('href', '/pool/POOL01/stats');
  });
});
