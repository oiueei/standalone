import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

const navigate = vi.fn();
vi.mock('react-router', async () => ({
  ...(await vi.importActual('react-router')),
  useNavigate: () => navigate,
}));

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));

vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));

import { apiFetch } from '../services/api';
import CollectionAvailabilityPage from './CollectionAvailabilityPage';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';
import ca from '../i18n/locales/ca.json';
import { dropHdsStyles } from '../test/dropHdsStyles';
import { settle } from '../test/settle';
import { axe, toHaveNoViolations } from 'jest-axe';
import { arrivalState } from '../hooks/useArrivalNotice';

// Save waits until something differs: a field these tests do not judge is edited.
const editNote = () =>
  fireEvent.change(document.querySelector('#availability-request-info'), {
    target: { value: 'Edited note.' },
  });

expect.extend(toHaveNoViolations);

// What other pages own: the PATCH of this page must leave all of it alone.
const OTHERS = {
  code: 'COL001',
  is_curator: true,
  headline: 'The Workshop',
  description: 'Tools and a bench',
  mode: 'PROPRIETARY',
  tags: ['Tools'],
  thumbnail: 'logo.png',
  theeeme: 'T2',
  koro: 'wave',
  home_page: 'https://example.test',
  allow_member_proposals: true,
  welcome_doc: 'welcome.pdf',
  digest_frequency: 'WEEKLY',
  language: 'ca',
  email_note: 'A note.',
  allowed_thing_types: ['LEND_THING'],
};

const LIBRARY = {
  ...OTHERS,
  kind: 'LIBRARY',
  request_info: 'Bring ID.',
  closed_dates: ['2099-12-25'],
  rental_durations: [7, 14],
  rental_weekdays: [5],
  deposit_policy: 'Back when returned.',
};

const SHED_DAYS = {
  ...OTHERS,
  kind: 'SHED',
  allowed_thing_types: ['RESERVE_THING'],
  request_info: 'Pickup Tuesdays.',
  closed_dates: [],
  rental_weekdays: [0, 1, 2, 3, 4],
  reservation_unit: 'DAY',
  reservation_max_days: 3,
  reservation_horizon_days: 60,
  reservation_max_active_per_member: 4,
  reservation_asks_phone: true,
  reservation_min_minutes: 30,
  reservation_max_minutes: 240,
  opening_hours: {},
};

const HOURS = { 0: [['10:00', '14:00']], 1: [['12:00', '16:00']] };
const SHED_HOURS = { ...SHED_DAYS, reservation_unit: 'HOUR', opening_hours: HOURS };

function mockApi({ collection, save = { ok: true } }) {
  apiFetch.mockImplementation((url, opts) => {
    if (opts?.method === 'PATCH') {
      return Promise.resolve({
        ok: save.ok,
        status: save.status ?? (save.ok ? 200 : 400),
        json: async () => save.body ?? {},
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => collection });
  });
}

const patchBody = () => {
  const call = apiFetch.mock.calls.find(([, opts]) => opts?.method === 'PATCH');
  return call ? JSON.parse(call[1].body) : null;
};
const keys = () => Object.keys(patchBody()).sort();

const renderPage = (kind = 'library') =>
  render(
    <MemoryRouter initialEntries={[`/${kind}/COL001/settings/availability`]}>
      <Routes>
        <Route path="/:kind/:code/settings/availability" element={<CollectionAvailabilityPage />} />
      </Routes>
    </MemoryRouter>
  );

const loaded = async () => {
  await screen.findByRole('heading', { level: 1, name: 'Availability' });
  await settle(apiFetch);
};
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await settle(apiFetch);
};

beforeEach(() => {
  dropHdsStyles();
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

describe('CollectionAvailabilityPage — a library', () => {
  test('saves exactly its seven fields and nothing the collection keeps elsewhere', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    editNote();
    await save();

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('/library/COL001', {
        state: arrivalState('collectionPage.saved'),
      })
    );
    expect(keys()).toEqual([
      'closed_dates',
      'deposit_policy',
      'lending_asks_contact',
      'lending_asks_terms',
      'rental_durations',
      'rental_weekdays',
      'request_info',
    ]);
  });

  test('saving without touching anything sends what was loaded', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    editNote();
    await save();

    expect(patchBody()).toEqual({
      request_info: 'Edited note.',
      closed_dates: '25/12/2099',
      rental_durations: [7, 14],
      rental_weekdays: [5],
      deposit_policy: 'Back when returned.',
      lending_asks_contact: false,
      lending_asks_terms: false,
    });
  });

  test('explains the languages of the note and of the policy above their fields', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    expect(screen.getByText(/The request-page note can hold one text per language/)).toBeVisible();
    expect(screen.getByText(/The deposit policy can hold one text per language/)).toBeVisible();
    expect(screen.getByText(/Shown at the top of the request page/)).toBeVisible();
    expect(screen.queryByText(/Leave empty if this collection/)).toBeNull();
  });
});

const STUDIO = {
  ...OTHERS,
  kind: 'STUDIO',
  allowed_thing_types: ['ORDER_THING'],
  request_info: 'Orders on Fridays.',
  closed_dates: [],
  rental_weekdays: [],
  reservation_asks_phone: false,
};

describe('CollectionAvailabilityPage — a studio', () => {
  test('has the request note and the phone switch, off, and nothing about closed days', async () => {
    mockApi({ collection: STUDIO });
    renderPage('studio');
    await loaded();

    const toggle = screen.getByLabelText(en.reservation.asksPhoneOrderFull);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelector('#availability-request-info')).not.toBeNull();
    expect(screen.queryByText(en.closedDates.label, { exact: false })).toBeNull();
  });

  test('turning it on is saved as the studio’s reservation_asks_phone', async () => {
    mockApi({ collection: STUDIO });
    renderPage('studio');
    await loaded();

    fireEvent.click(screen.getByLabelText(en.reservation.asksPhoneOrderFull));
    await save();

    expect(patchBody().reservation_asks_phone).toBe(true);
  });

  test('an unchanged save keeps it as it was loaded', async () => {
    mockApi({ collection: { ...STUDIO, reservation_asks_phone: true } });
    renderPage('studio');
    await loaded();

    editNote();
    await save();

    expect(patchBody().reservation_asks_phone).toBe(true);
  });
});

describe('CollectionAvailabilityPage — a shed by day', () => {
  test('saves its fields, with no opening hours and no minutes', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    editNote();
    await save();

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('/shed/COL001', {
        state: arrivalState('collectionPage.saved'),
      })
    );
    expect(keys()).toEqual([
      'closed_dates',
      'rental_weekdays',
      'request_info',
      'reservation_asks_phone',
      'reservation_horizon_days',
      'reservation_max_active_per_member',
      'reservation_max_days',
      'reservation_unit',
      'things_own_schedule',
    ]);
  });

  test('the saved phone switch is on after loading and is sent as it was', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(screen.getByLabelText(/Ask for a contact phone/)).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    editNote();
    await save();

    expect(patchBody()).toMatchObject({
      reservation_asks_phone: true,
      reservation_unit: 'DAY',
      reservation_max_days: 3,
      reservation_horizon_days: 60,
      reservation_max_active_per_member: 4,
      rental_weekdays: [0, 1, 2, 3, 4],
    });
  });
});

describe('CollectionAvailabilityPage — a shed by hour', () => {
  test('saves its fields, with the minutes and the hours and no longest-in-days', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();

    editNote();
    await save();

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(keys()).toEqual([
      'closed_dates',
      'opening_hours',
      'rental_weekdays',
      'request_info',
      'reservation_asks_phone',
      'reservation_horizon_days',
      'reservation_max_active_per_member',
      'reservation_max_minutes',
      'reservation_min_minutes',
      'reservation_unit',
      'things_own_schedule',
    ]);
  });

  test('saving without touching anything leaves every saved value as it was', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();

    editNote();
    await save();

    expect(patchBody()).toEqual({
      request_info: 'Edited note.',
      closed_dates: '',
      rental_weekdays: [0, 1, 2, 3, 4],
      reservation_horizon_days: 60,
      reservation_max_active_per_member: 4,
      reservation_asks_phone: true,
      reservation_unit: 'HOUR',
      reservation_min_minutes: 30,
      reservation_max_minutes: 240,
      opening_hours: HOURS,
      things_own_schedule: false,
    });
  });

  test('explains the format of the hours in a notice and leaves out the helper line', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();

    expect(screen.getByText(/each a list of \["HH:MM","HH:MM"\] ranges — e\.g\./)).toBeVisible();
    expect(
      screen.getByText('{"0": [["10:00","14:00"],["16:00","20:00"]], "1": [["12:00","16:00"]]}')
    ).toBeVisible();
    expect(screen.getByText(/Leave a day out, or give it an empty list/)).toBeVisible();
    // The notice replaces the helper under the field: it is not said twice.
    expect(screen.getAllByText(/Leave a day out, or give it an empty list/)).toHaveLength(1);
  });

  test('going from day to hour with no opening hours does not save, and says why', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    fireEvent.click(screen.getByRole('radio', { name: /By hour/ }));
    expect(
      await screen.findByText(
        'With no opening hours, nobody can book: add at least one time range.'
      )
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(
        'To book by the hour, add at least one time range to “Weekly opening hours”.'
      )
    ).toBeVisible();
    expect(patchBody()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  test('opening hours that are not valid JSON do not save either', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();
    editNote();
    const field = screen.getByRole('textbox', { name: /Weekly opening hours/ });
    fireEvent.change(field, { target: { value: '{"0": [[' } });
    fireEvent.blur(field);

    // Save is disabled and says why above itself; nothing can be sent.
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();
    expect(document.getElementById(saveButton.getAttribute('aria-describedby'))).toHaveTextContent(
      "The opening hours aren't valid JSON."
    );
    expect(patchBody()).toBeNull();

    // Fixed: enabled, and the notice goes.
    fireEvent.change(field, { target: { value: JSON.stringify(HOURS) } });
    fireEvent.blur(field);
    expect(saveButton).toBeEnabled();
    expect(saveButton).not.toHaveAttribute('aria-describedby');
  });

  test('pasting hours after switching to hours lets it save, with unit and hours together', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();
    fireEvent.click(screen.getByRole('radio', { name: /By hour/ }));
    const field = await screen.findByRole('textbox', { name: /Weekly opening hours/ });
    fireEvent.change(field, { target: { value: JSON.stringify(HOURS) } });
    fireEvent.blur(field);

    await save();

    expect(patchBody()).toMatchObject({ reservation_unit: 'HOUR', opening_hours: HOURS });
    expect(patchBody()).not.toHaveProperty('reservation_max_days');
  });
});

describe('CollectionAvailabilityPage — the rest', () => {
  test('a stall has no such page: the app’s not-found page', async () => {
    mockApi({ collection: { ...OTHERS, kind: 'STALL' } });
    renderPage('stall');

    expect(await screen.findByText('Page not found')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Availability' })).toBeNull();
  });

  test('a collection that cannot be read gives no form, so there is nothing to save', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    );
    renderPage();

    expect(await screen.findByText(en.editCollection.errorLoading)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(patchBody()).toBeNull();
  });

  test('a refusal of the server is shown as its own message', async () => {
    mockApi({
      collection: LIBRARY,
      save: { ok: false, status: 400, body: { closed_dates: ['Bad date, said the server.'] } },
    });
    renderPage();
    await loaded();

    editNote();
    await save();

    expect(await screen.findByText(/Bad date, said the server/)).toBeVisible();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('CollectionAvailabilityPage — the fields of a library', () => {
  const chip = (name) => screen.getByRole('button', { name });

  test('the request-page note shows what is stored and an edit reaches the PATCH, trimmed', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();
    const note = screen.getByRole('textbox', { name: en.requestInfo.label });
    expect(note).toHaveValue('Bring ID.');

    fireEvent.change(note, { target: { value: '  Pickup is Tuesdays only.  ' } });
    await save();

    expect(patchBody().request_info).toBe('Pickup is Tuesdays only.');
  });

  test('the note’s counter is the 512-per-language one, and past it the error shows at once', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();
    const note = screen.getByRole('textbox', { name: en.requestInfo.label });

    fireEvent.change(note, { target: { value: 'Bring ID.' } });
    expect(screen.getByText('9/512')).toBeInTheDocument();

    fireEvent.change(note, { target: { value: 'x'.repeat(513) } });
    expect(screen.getAllByText('Maximum 512 characters per language.').length).toBeGreaterThan(0);
    // …announced through the field, not only painted.
    expect(note.getAttribute('aria-describedby')).toContain('availability-request-info-error');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(patchBody()).toBeNull();
  });

  test('a deposit policy past 256 says so and Save is disabled until it fits again', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();
    const policy = screen.getByRole('textbox', { name: /deposit policy/i });
    editNote();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeEnabled();

    fireEvent.change(policy, { target: { value: 'x'.repeat(257) } });
    expect(screen.getAllByText(en.rental.depositPolicyMaxLength).length).toBeGreaterThan(0);
    expect(saveButton).toBeDisabled();

    fireEvent.change(policy, { target: { value: 'x'.repeat(256) } });
    expect(screen.queryByText(en.rental.depositPolicyMaxLength)).toBeNull();
    expect(saveButton).toBeEnabled();
  });

  test('a note past 512 disables Save, and a shed has no deposit field to hold it back', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const note = screen.getByRole('textbox', { name: en.requestInfo.label });

    fireEvent.change(note, { target: { value: 'x'.repeat(513) } });
    expect(saveButton).toBeDisabled();
    fireEvent.change(note, { target: { value: 'short' } });
    expect(saveButton).toBeEnabled();
  });

  test('the deposit policy starts empty, shows what is stored and sends what is typed', async () => {
    mockApi({ collection: { ...LIBRARY, deposit_policy: '' } });
    renderPage();
    await loaded();
    const policy = screen.getByRole('textbox', { name: /deposit policy/i });
    expect(policy).toHaveValue('');

    fireEvent.change(policy, { target: { value: '50 €, back when the drill comes home' } });
    await save();

    expect(patchBody().deposit_policy).toBe('50 €, back when the drill comes home');
  });

  test('the weekday chips use Python numbering and stay sorted', async () => {
    mockApi({ collection: { ...LIBRARY, rental_weekdays: [4] } });
    renderPage();
    await loaded();
    expect(chip('Friday')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Tuesday')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(chip('Monday'));
    fireEvent.click(chip('Sunday'));
    await save();

    expect(patchBody().rental_weekdays).toEqual([0, 4, 6]);
  });

  test('a chip pressed again takes its day out', async () => {
    mockApi({ collection: { ...LIBRARY, rental_weekdays: [0, 2, 4] } });
    renderPage();
    await loaded();

    fireEvent.click(chip('Wednesday'));
    await save();

    expect(patchBody().rental_weekdays).toEqual([0, 4]);
  });

  test('the lengths are offered labelled, the stored ones are selected, and a pick is a number', async () => {
    mockApi({ collection: { ...LIBRARY, rental_durations: [7] } });
    renderPage();
    await loaded();
    const lengths = screen.getByRole('combobox', { name: /length|duration/i });

    fireEvent.click(lengths);
    expect(screen.getByRole('option', { name: '1 week', selected: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '1 day' }));
    await save();

    expect(patchBody().rental_durations).toEqual([1, 7]);
    expect(patchBody().rental_durations.every((d) => typeof d === 'number')).toBe(true);
  });
});

describe('CollectionAvailabilityPage — the fields of a shed', () => {
  const horizon = () =>
    screen.getByRole('spinbutton', { name: 'How far ahead members can book (days)' });
  const maxDays = () => screen.getByRole('spinbutton', { name: 'Longest reservation (days)' });

  test('how it is booked: two radios, the stored one checked', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: 'By day' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'By hour' })).not.toBeChecked();
  });

  test('by day: the day fields and the open weekdays, not the hour ones', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(maxDays()).toHaveValue(3);
    expect(screen.getByRole('group', { name: 'Days open for reservations' })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Shortest reservation (minutes)' })).toBeNull();
    expect(screen.queryByText('Weekly opening hours')).toBeNull();
    expect(horizon()).toHaveValue(60);
    expect(
      screen.getByRole('spinbutton', { name: 'Maximum active reservations per member' })
    ).toHaveValue(4);
  });

  test('by hour: the minute fields with their stored values, not the day ones', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();

    expect(screen.getByRole('radio', { name: 'By hour' })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: 'Shortest reservation (minutes)' })).toHaveValue(
      30
    );
    expect(screen.getByRole('spinbutton', { name: 'Longest reservation (minutes)' })).toHaveValue(
      240
    );
    expect(screen.getByRole('textbox', { name: /Weekly opening hours/ })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Longest reservation (days)' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Days open for reservations' })).toBeNull();
    // …and the two limits that belong to either unit are still there.
    expect(horizon()).toBeInTheDocument();
  });

  test('a day chosen on the weekday row is stored as its Python number', async () => {
    mockApi({ collection: { ...SHED_DAYS, rental_weekdays: [] } });
    renderPage('shed');
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'Wednesday' }));
    await save();

    expect(patchBody().rental_weekdays).toEqual([2]);
  });

  test('a number typed into a day field is saved even if the field never lost focus', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    fireEvent.change(horizon(), { target: { value: '30' } });
    fireEvent.change(maxDays(), { target: { value: '5' } });
    await save();

    expect(patchBody()).toMatchObject({ reservation_horizon_days: 30, reservation_max_days: 5 });
  });

  test('the phone switch turned off reaches the PATCH, and on again too', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();
    const phone = () => screen.getByLabelText(/Ask for a contact phone/);

    fireEvent.click(phone());
    expect(phone()).toHaveAttribute('aria-pressed', 'false');
    await save();
    expect(patchBody().reservation_asks_phone).toBe(false);
  });

  test('a shed that does not ask for a phone, turning it on reaches the PATCH', async () => {
    mockApi({ collection: { ...SHED_DAYS, reservation_asks_phone: false } });
    renderPage('shed');
    await loaded();

    fireEvent.click(screen.getByLabelText(/Ask for a contact phone/));
    await save();

    expect(patchBody().reservation_asks_phone).toBe(true);
  });

  test('has no accessibility violations, by day and by hour', async () => {
    mockApi({ collection: SHED_DAYS });
    const day = renderPage('shed');
    await loaded();
    expect(await axe(day.container)).toHaveNoViolations();
    day.unmount();

    mockApi({ collection: SHED_HOURS });
    const hour = renderPage('shed');
    await loaded();
    expect(await axe(hour.container)).toHaveNoViolations();
  });
});

/**
 * A shed may let each machine or space keep its own days or hours (set on the thing).
 * The switch sits right under what a thing may replace: the open weekdays by day, the
 * opening hours by hour. A library has no such thing.
 */
describe('CollectionAvailabilityPage — each machine with its own schedule', () => {
  const SWITCH = /Each machine or space can have its own days and hours/;
  const following = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  test('by day, the switch comes right after the open weekdays', async () => {
    mockApi({ collection: SHED_DAYS });
    const { container } = renderPage('shed');
    await loaded();

    const toggle = screen.getByLabelText(SWITCH);
    const days = container.querySelector('#availability-reservation-weekdays-label');
    const chipsField = days.closest('.weekday-field');
    expect(following(chipsField, toggle)).toBe(true);
    expect(chipsField.nextElementSibling).toContainElement(toggle);
  });

  test('by hour, the switch comes right after the opening hours', async () => {
    mockApi({ collection: SHED_HOURS });
    const { container } = renderPage('shed');
    await loaded();

    const toggle = screen.getByLabelText(SWITCH);
    const hours = container.querySelector('#availability-opening-hours');
    expect(following(hours, toggle)).toBe(true);
    // Nothing that is a field stands between the hours and the switch.
    const between = [...document.querySelectorAll('input, textarea, button')].filter(
      (el) => following(hours, el) && following(el, toggle)
    );
    expect(between).toEqual([]);
  });

  test('a library has no such switch', async () => {
    mockApi({ collection: LIBRARY });
    renderPage('library');
    await loaded();

    expect(screen.queryByLabelText(SWITCH)).toBeNull();
    editNote();
    await save();
    expect(patchBody()).not.toHaveProperty('things_own_schedule');
  });

  test('it loads as saved and the PATCH carries it off and on', async () => {
    mockApi({ collection: { ...SHED_DAYS, things_own_schedule: true } });
    renderPage('shed');
    await loaded();
    const toggle = () => screen.getByLabelText(SWITCH);
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toggle());
    editNote();
    await save();
    expect(patchBody().things_own_schedule).toBe(false);

    apiFetch.mockClear();
    fireEvent.click(toggle());
    await save();
    expect(patchBody().things_own_schedule).toBe(true);
  });

  test('has no accessibility violations with the switch on', async () => {
    mockApi({ collection: { ...SHED_HOURS, things_own_schedule: true } });
    const { container } = renderPage('shed');
    await loaded();

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('CollectionAvailabilityPage — an hourly space with no opening hours', () => {
  const NONE_OPEN = 'With no opening hours, nobody can book: add at least one time range.';

  test('every day given an empty list is the same as none: it warns, and does not save', async () => {
    mockApi({
      collection: {
        ...SHED_HOURS,
        opening_hours: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
      },
    });
    renderPage('shed');
    await loaded();
    expect(screen.getByText(NONE_OPEN)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(/To book by the hour, add at least one time range/)
    ).toBeVisible();
    expect(patchBody()).toBeNull();
  });

  test('a week of days with no ranges typed in is no schedule either', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();
    fireEvent.click(screen.getByRole('radio', { name: /By hour/ }));
    const hours = await screen.findByRole('textbox', { name: /Weekly opening hours/ });
    fireEvent.change(hours, { target: { value: '{"0": [], "3": []}' } });
    fireEvent.blur(hours);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(/To book by the hour, add at least one time range/)
    ).toBeVisible();
    expect(patchBody()).toBeNull();
  });

  test('one range on one day is enough: no warning', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();

    expect(screen.queryByText(NONE_OPEN)).toBeNull();
  });

  test('a space booked by the day has no opening hours to miss', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(screen.queryByText(NONE_OPEN)).toBeNull();
  });

  test('while the JSON cannot be read, the field’s own error speaks and the warning does not', async () => {
    mockApi({ collection: { ...SHED_HOURS, opening_hours: {} } });
    renderPage('shed');
    await loaded();
    const field = screen.getByRole('textbox', { name: /Weekly opening hours/ });

    fireEvent.change(field, { target: { value: '{"0": [' } });
    fireEvent.blur(field);

    expect(screen.getAllByText(/isn.t valid JSON|valid JSON/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(NONE_OPEN)).toBeNull();
  });

  test('fixing the draft lets the corrected schedule through', async () => {
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();
    const field = screen.getByRole('textbox', { name: /Weekly opening hours/ });
    fireEvent.change(field, { target: { value: '{"0": [["10:00","14:00"]],}' } });
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: '{"0": [["09:00","13:00"]]}' } });
    fireEvent.blur(field);

    await save();

    expect(patchBody().opening_hours).toEqual({ 0: [['09:00', '13:00']] });
  });

  test('leaving "By hour" and coming back drops the refusal with the broken draft', async () => {
    // Switching to day unmounts the field, and coming back remounts it showing the last good
    // schedule with no error: a refusal that outlived the draft would block a save with
    // nothing on screen to fix.
    mockApi({ collection: SHED_HOURS });
    renderPage('shed');
    await loaded();
    const field = screen.getByRole('textbox', { name: /Weekly opening hours/ });
    fireEvent.change(field, { target: { value: 'not json' } });
    fireEvent.blur(field);
    fireEvent.click(screen.getByRole('radio', { name: 'By day' }));
    fireEvent.click(screen.getByRole('radio', { name: 'By hour' }));
    expect(screen.getByRole('textbox', { name: /Weekly opening hours/ })).toHaveValue(
      JSON.stringify(HOURS)
    );

    editNote();
    await save();

    expect(patchBody().opening_hours).toEqual(HOURS);
  });
});

describe('CollectionAvailabilityPage — asking a borrower for contact details', () => {
  // Like the phone switch: found by its label, its state is `aria-pressed`.
  const toggle = () => screen.getByLabelText(/Ask for a full contact when borrowing/);

  test('a library has the switch, off by default, after the closures and before the lengths', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    const control = toggle();
    expect(control).toHaveAttribute('aria-pressed', 'false');
    const closures = screen.getByLabelText(/Holidays and closures/);
    const lengths = screen.getByText('Rental lengths');
    expect(
      closures.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      control.compareDocumentPosition(lengths) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  test('turning it on is sent with the rest of the library’s fields', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    fireEvent.click(toggle());
    await save();

    expect(patchBody().lending_asks_contact).toBe(true);
  });

  test('a library that already asks opens with it on and keeps it when saved untouched', async () => {
    mockApi({ collection: { ...LIBRARY, lending_asks_contact: true } });
    renderPage();
    await loaded();

    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    editNote();
    await save();

    expect(patchBody().lending_asks_contact).toBe(true);
  });

  test('turning it off again is sent as off', async () => {
    mockApi({ collection: { ...LIBRARY, lending_asks_contact: true } });
    renderPage();
    await loaded();

    fireEvent.click(toggle());
    await save();

    expect(patchBody().lending_asks_contact).toBe(false);
  });

  test('a shed has no such switch and sends no such field', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(screen.queryByLabelText(/Ask for a full contact when borrowing/)).toBeNull();
    editNote();
    await save();

    expect(patchBody()).not.toHaveProperty('lending_asks_contact');
  });
});

describe('CollectionAvailabilityPage — a library that asks borrowers to accept its terms', () => {
  const terms = () => screen.getByLabelText(en.lendingTerms.switchLabel);
  const contact = () => screen.getByLabelText(/Ask for a full contact when borrowing/);

  test('has the switch right under the contact one, off by default', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    expect(terms()).toHaveAttribute('aria-pressed', 'false');
    expect(terms()).toBeEnabled();
    expect(
      contact().compareDocumentPosition(terms()) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      terms().compareDocumentPosition(screen.getByText('Rental lengths')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  test('turning it on is sent with the rest', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    fireEvent.click(terms());
    await save();

    expect(patchBody().lending_asks_terms).toBe(true);
    expect(patchBody().lending_asks_contact).toBe(false);
  });

  test('a library that already asks opens with it on, keeps it saved untouched, and can turn it off', async () => {
    mockApi({ collection: { ...LIBRARY, lending_asks_terms: true } });
    renderPage();
    await loaded();

    expect(terms()).toHaveAttribute('aria-pressed', 'true');
    editNote();
    await save();
    expect(patchBody().lending_asks_terms).toBe(true);

    apiFetch.mockClear();
    fireEvent.click(terms());
    await save();
    expect(patchBody().lending_asks_terms).toBe(false);
  });

  test('without a welcome document the switch is disabled, says why, and stays off', async () => {
    mockApi({ collection: { ...LIBRARY, welcome_doc: '' } });
    renderPage();
    await loaded();

    expect(terms()).toBeDisabled();
    expect(terms()).toHaveAttribute('aria-pressed', 'false');
    // Said in a visible notice under the switch, and read with it.
    const why = screen.getByText(/Upload a welcome document in/);
    expect(why).not.toHaveClass('text-muted');
    expect(why.closest('section')).toHaveAttribute('id', 'availability-terms-wait');
    expect(terms()).toHaveAccessibleDescription(/Upload a welcome document in Notifications/);
    fireEvent.click(terms());
    expect(terms()).toHaveAttribute('aria-pressed', 'false');
  });

  test("the line sends the owner to the collection's Notifications page, where the document is uploaded", async () => {
    mockApi({ collection: { ...LIBRARY, welcome_doc: '' } });
    renderPage();
    await loaded();

    const link = screen.getByRole('link', { name: 'Notifications' });
    expect(link).toHaveAttribute('href', '/library/COL001/settings/notifications');
    expect(link.closest('section')).toHaveAttribute('id', 'availability-terms-wait');
  });

  test.each([
    ['en', en],
    ['es', es],
    ['ca', ca],
  ])('in %s the warning and the server refusal name Notifications, not General', (_lang, tr) => {
    const page = { en: 'Notifications', es: 'Notificaciones', ca: 'Notificacions' }[_lang];
    expect(tr.lendingTerms.needsWelcomeDoc).toContain(`<0>${page}</0>`);
    expect(tr.requestErrors.terms_need_welcome_doc).toContain(page);
    expect(tr.lendingTerms.needsWelcomeDoc).not.toContain('General');
    expect(tr.requestErrors.terms_need_welcome_doc).not.toContain('General');
  });

  test('with a document there is no such line', async () => {
    mockApi({ collection: LIBRARY });
    renderPage();
    await loaded();

    expect(screen.queryByText(/Upload a welcome document in/)).toBeNull();
  });

  test('a library already on that lost its document shows it off but sends what it had', async () => {
    mockApi({ collection: { ...LIBRARY, welcome_doc: '', lending_asks_terms: true } });
    renderPage();
    await loaded();

    expect(terms()).toHaveAttribute('aria-pressed', 'false');
    editNote();
    await save();

    expect(patchBody().lending_asks_terms).toBe(true);
  });

  test('a shed has no such switch and sends no such field', async () => {
    mockApi({ collection: SHED_DAYS });
    renderPage('shed');
    await loaded();

    expect(screen.queryByLabelText(/accept the terms/)).toBeNull();
    expect(screen.queryByText(/Upload a welcome document in/)).toBeNull();
    editNote();
    await save();

    expect(patchBody()).not.toHaveProperty('lending_asks_terms');
  });
});

/**
 * The settings of a network are its founder's: a dinamizador (a co-curator) is sent
 * back to the collection. `useCollectionForm` keeps that rule by default; only a page
 * that is each curator's own (Google Calendar) asks it for another.
 */
test('a co-curator of a network is sent back to the collection', async () => {
  mockApi({ collection: { ...LIBRARY, mode: 'NETWORK', owner: 'FOUN01' } });
  localStorage.setItem('userCode', 'ABC123');
  render(
    <MemoryRouter initialEntries={['/library/COL001/settings/availability']}>
      <Routes>
        <Route path="/:kind/:code/settings/availability" element={<CollectionAvailabilityPage />} />
        <Route path="/:kind/:code" element={<div data-testid="the-collection" />} />
      </Routes>
    </MemoryRouter>
  );

  expect(await screen.findByTestId('the-collection')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { level: 1, name: 'Availability' })).toBeNull();
});
