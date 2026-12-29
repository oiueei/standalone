import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));
vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));
// What is under test is the page's wiring of each value into what it sends, not the uploads.
vi.mock('../components/ImageUpload', () => ({
  default: ({ id, onChange }) => (
    <input data-testid={`upload-${id}`} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('../components/PdfUpload', () => ({
  default: ({ id, onChange }) => (
    <input data-testid={`upload-${id}`} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('../components/GalleryUpload', () => ({
  default: ({ onChange }) => (
    <input
      data-testid="upload-gallery"
      onChange={(e) =>
        onChange(
          e.target.value
            .split(',')
            .filter(Boolean)
            .map((publicId) => ({ publicId }))
        )
      }
    />
  ),
}));

import i18n from '../i18n';
import en from '../i18n/locales/en.json';
import { apiFetch } from '../services/api';
import { weekdayLabel } from '../utils/rental';
import EditThingPage from '../pages/EditThingPage';
import EditCollectionPage from '../pages/EditCollectionPage';
import CollectionAppearancePage from '../pages/CollectionAppearancePage';
import CollectionNotificationsPage from '../pages/CollectionNotificationsPage';
import CollectionAvailabilityPage from '../pages/CollectionAvailabilityPage';
import OrganisationPage from '../pages/OrganisationPage';
import EditProfilePage from '../pages/EditProfilePage';
import NotificationsPage from '../pages/NotificationsPage';
import { dropHdsStyles } from './dropHdsStyles';
import { settle } from './settle';

const WAITING = en.formWait.unchanged;

const answer = (data, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => data,
  clone() {
    return answer(data, status);
  },
});

function serve(routes) {
  apiFetch.mockImplementation(async (url) => {
    const hit = routes.find(([pattern]) => pattern.test(url));
    return answer(hit ? hit[1] : {});
  });
}

const byId = (id) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id}`);
  return element;
};
const click = (element) => fireEvent.click(element);
const change = (element, value) => fireEvent.change(element, { target: { value } });

// One field of the form: the key it sends, how to change it and how to put it back.
const text = (key, id, original, other = `${original} more`) => [
  key,
  () => change(byId(id), other),
  () => change(byId(id), original),
];
// HDS hands a typed date over when the field is left.
const date = (key, id, original, other) => {
  const type = (value) => () => {
    change(byId(id), value);
    fireEvent.blur(byId(id));
  };
  return [key, type(other), type(original)];
};
const flip = (key, find) => [key, () => click(find()), () => click(find())];
const upload = (key, testId, original, other = 'oiueei/new') => [
  key,
  () => change(screen.getByTestId(testId), other),
  () => change(screen.getByTestId(testId), original),
];
const choose = (key, label, option, back) => {
  const pick = (name) => async () => {
    const box = screen.getByRole('combobox', { name: label });
    // HDS may leave the list open after a choice: a second press would close it.
    if (box.getAttribute('aria-expanded') !== 'true') click(box);
    click(await screen.findByRole('option', { name }));
  };
  return [key, pick(option), pick(back)];
};
const radio = (key, name, back) => [
  key,
  () => click(screen.getByRole('radio', { name })),
  () => click(screen.getByRole('radio', { name: back })),
];
const weekday = (key, day) =>
  flip(key, () => screen.getByRole('button', { name: weekdayLabel(day, 'en') }));

const saveButton = () => screen.getByRole('button', { name: en.common.save });

function expectWaiting() {
  expect(saveButton()).toBeDisabled();
  expect(saveButton()).toHaveAccessibleDescription(new RegExp(WAITING.replace('.', '\\.')));
}

async function expectEachFieldToCount(fields) {
  for (const [key, forth, back] of fields) {
    await forth();
    await waitFor(() => expect(saveButton(), `changing ${key}`).toBeEnabled());
    await back();
    await waitFor(() => expect(saveButton(), `${key} back as it was`).toBeDisabled());
  }
}

// Everything the page puts in the body has a field above: one added to the body without a
// field here fails, so it cannot slip past the comparison unnoticed.
async function expectTheFieldsToCoverTheBody(fields, method = 'PATCH') {
  await fields[0][1]();
  click(saveButton());
  await settle(apiFetch);
  const call = apiFetch.mock.calls.find(([, options]) => options?.method === method);
  const covered = new Set(fields.map(([key]) => key));
  expect(Object.keys(JSON.parse(call[1].body)).filter((key) => !covered.has(key))).toEqual([]);
}

const mount = (path, route, element) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={element} />
        <Route path="*" element={<div />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(async () => {
  dropHdsStyles();
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(() => i18n.changeLanguage('en'));
});

describe('the edit form of a thing waits until something differs', () => {
  const BASE = {
    code: 'THG001',
    headline: 'Drill',
    description: 'A drill',
    thumbnail: 'oiueei/thumb',
    condition: 'USED',
    gallery: ['a'],
    gallery_urls: ['http://x/a.png'],
    instructions_doc: 'oiueei/doc',
    tags: ['Tools'],
    collection_tags: ['Tools', 'Wood'],
    collection_code: 'COL001',
  };
  const common = () => [
    text('headline', 'edit-thing-headline', 'Drill'),
    text('description', 'edit-thing-description', 'A drill'),
    upload('thumbnail', 'upload-edit-thing-thumbnail', 'oiueei/thumb'),
    upload('gallery', 'upload-gallery', 'a', 'a,b'),
    upload('instructions_doc', 'upload-edit-thing-instructions', 'oiueei/doc'),
  ];
  const tags = () => choose('tags', /Tags/, 'Wood', 'Wood');
  const condition = () => choose('condition', /Condition/, en.condition.NEW, en.condition.USED);

  async function open(thing) {
    serve([[/\/things\/THG001\/$/, { ...BASE, ...thing }]]);
    mount('/things/THG001/edit', '/things/:thingCode/edit', <EditThingPage />);
    await screen.findByDisplayValue('Drill');
    await settle(apiFetch);
  }

  test('a loan: price, deposit, place, units, tags and pause days', async () => {
    await open({
      type: 'RENT_THING',
      collection_kind: 'LIBRARY',
      collection_allowed_thing_types: ['LEND_THING', 'RENT_THING'],
      fee: '5.00',
      deposit: '20.00',
      location: 'Hall',
      units: 2,
      paused_from: '2099-01-10',
      paused_until: '2099-01-20',
    });
    expectWaiting();
    const fields = [
      ...common(),
      condition(),
      tags(),
      text('fee', 'edit-thing-fee', '5', '7'),
      text('deposit', 'edit-thing-deposit', '20', '25'),
      text('location', 'edit-thing-location', 'Hall'),
      text('units', 'edit-thing-units', '2', '3'),
      date('paused_from', 'edit-thing-paused-from', '10/01/2099', '11/01/2099'),
      date('paused_until', 'edit-thing-paused-until', '20/01/2099', '21/01/2099'),
      flip('pause switch', () => screen.getByLabelText(en.thingPause.toggleLabel)),
    ];
    await expectEachFieldToCount(fields);
    // A loan's availability is live: it is sent empty, with no field to change it.
    await expectTheFieldsToCoverTheBody([...fields, ['availability']]);
  });

  test('a sale in a stall: availability and the endless switch', async () => {
    await open({
      type: 'SELL_THING',
      collection_kind: 'STALL',
      collection_allowed_thing_types: ['GIFT_THING', 'SELL_THING'],
      fee: '5.00',
      availability: 'IMMEDIATE',
      location: '',
    });
    expectWaiting();
    const fields = [
      ...common(),
      condition(),
      tags(),
      text('fee', 'edit-thing-fee', '5', '7'),
      text('location', 'edit-thing-location', '', 'Hall'),
      choose('availability', /Availability/, en.availability.NEXT_WEEK, en.availability.IMMEDIATE),
      flip('is_endless', () => screen.getByLabelText(en.endless.label)),
    ];
    await expectEachFieldToCount(fields);
    // A library's deposit is sent as null from here, with no field to change it.
    await expectTheFieldsToCoverTheBody([...fields, ['deposit']]);
  });

  test('a thing made to order: notice and how many at a time', async () => {
    await open({
      type: 'ORDER_THING',
      collection_kind: 'STUDIO',
      order_notice_days: 2,
      order_max_quantity: 4,
    });
    expectWaiting();
    await expectEachFieldToCount([
      text('order_notice_days', 'edit-thing-order-notice', '2', '3'),
      text('order_max_quantity', 'edit-thing-order-max', '4', '5'),
    ]);
  });

  test('a shared thing of a pool: its rules', async () => {
    await open({
      type: 'ASSET_THING',
      collection_kind: 'POOL',
      asset_unit: 'DAY',
      asset_min: 2,
      asset_max: 5,
      asset_notice_hours: 24,
      asset_horizon_days: 60,
    });
    expectWaiting();
    await expectEachFieldToCount([
      text('asset_min', 'edit-thing-asset-min', '2', '3'),
      text('asset_max', 'edit-thing-asset-max', '5', '6'),
      text('asset_notice_hours', 'edit-thing-asset-notice', '24', '25'),
      text('asset_horizon_days', 'edit-thing-asset-horizon', '60', '61'),
    ]);
    click(screen.getByRole('radio', { name: en.thingForm.assetUnitHour }));
    expect(saveButton()).toBeEnabled();
  });

  test('a space with its own hours', async () => {
    const hours = { 0: [['10:00', '14:00']] };
    await open({
      type: 'RESERVE_THING',
      collection_kind: 'SHED',
      collection_things_own_schedule: true,
      reservation_unit: 'HOUR',
      own_opening_hours: hours,
    });
    expectWaiting();
    const field = byId('edit-thing-own-hours');
    change(field, JSON.stringify({ 1: [['10:00', '14:00']] }));
    fireEvent.blur(field);
    expect(saveButton()).toBeEnabled();
    change(field, JSON.stringify(hours));
    fireEvent.blur(field);
    expect(saveButton()).toBeDisabled();
  });

  test('a space with its own days', async () => {
    await open({
      type: 'RESERVE_THING',
      collection_kind: 'SHED',
      collection_things_own_schedule: true,
      reservation_unit: 'DAY',
      own_open_weekdays: [1, 3],
    });
    expectWaiting();
    await expectEachFieldToCount([
      weekday('own_open_weekdays', 2),
      weekday('own_open_weekdays', 1),
    ]);
  });

  test('what is missing is said instead, and a change of language does not count as one', async () => {
    await open({ type: 'GIFT_THING', collection_kind: 'STALL' });
    expectWaiting();

    change(byId('edit-thing-headline'), '');
    expect(saveButton()).toHaveAccessibleDescription(/Missing: title\./);
    expect(saveButton()).not.toHaveAccessibleDescription(new RegExp(en.formWait.unchanged));
    change(byId('edit-thing-headline'), 'Drill');

    await act(() => i18n.changeLanguage('es'));
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveAccessibleDescription(
      /Todavía no has cambiado nada\./
    );
  });
});

describe('the settings of a collection wait until something differs', () => {
  async function open(path, route, element, collection) {
    serve([
      [
        /\/theeemes\//,
        [
          { code: 'T1', name: 'Bus', color_01: 'bus', color_02: 'engel', color_03: 'metro' },
          { code: 'T2', name: 'Tram', color_01: 'tram', color_02: 'engel', color_03: 'metro' },
        ],
      ],
      [
        /\/collections\/COL001\/$/,
        { code: 'COL001', is_curator: true, owner: 'USR001', ...collection },
      ],
    ]);
    mount(path, route, element);
    await settle(apiFetch);
    await screen.findByRole('button', { name: en.common.save });
  }

  test('General', async () => {
    await open('/library/COL001/edit', '/library/:code/edit', <EditCollectionPage />, {
      kind: 'LIBRARY',
      headline: 'Tool shed',
      description: 'Tools',
      status: 'ACTIVE',
      mode: 'COMMUNITY',
      visibility: 'PUBLIC',
      search_listed: false,
      allowed_thing_types: ['LEND_THING', 'RENT_THING'],
      accepts_donations: true,
      donations_info: 'Leave them at the door',
    });
    expectWaiting();
    const fields = [
      text('headline', 'edit-collection-headline', 'Tool shed'),
      text('description', 'edit-collection-description', 'Tools'),
      choose(
        'status',
        /State|Status/,
        en.editCollection.statusInactive,
        en.editCollection.statusActive
      ),
      radio('mode', /^Proprietary:/, /^Community:/),
      flip('visibility', () => byId('edit-collection-visibility')),
      flip('search_listed', () => byId('edit-collection-search-listed')),
      flip('allowed_thing_types', () => byId('edit-collection-members-price')),
      flip('accepts_donations', () => byId('edit-collection-donations')),
      text('donations_info', 'edit-collection-donations-info', 'Leave them at the door'),
    ];
    await expectEachFieldToCount(fields);
    await expectTheFieldsToCoverTheBody(fields);
  });

  test('Appearance', async () => {
    await open(
      '/library/COL001/settings/appearance',
      '/library/:code/settings/appearance',
      <CollectionAppearancePage />,
      {
        kind: 'LIBRARY',
        headline: 'Tool shed',
        thumbnail: 'oiueei/logo',
        theeeme: 'T1',
        koro: 'calm',
        tags: ['Old'],
        home_page: 'https://old.example/',
        slug: 'shed',
      }
    );
    await screen.findByRole('radio', { name: 'Tram' });
    expectWaiting();
    const fields = [
      upload('thumbnail', 'upload-appearance-thumbnail', 'oiueei/logo'),
      radio('theeeme', 'Tram', 'Bus'),
      radio('koro', en.koro.wave, en.koro.calm),
      [
        'tags',
        () => {
          change(byId('collection-tag-input'), 'New');
          fireEvent.keyDown(byId('collection-tag-input'), { key: 'Enter' });
        },
        () => click(screen.getByRole('button', { name: /New/ })),
      ],
      text('home_page', 'appearance-home-page', 'https://old.example/', 'https://new.example/'),
      text('slug', 'appearance-slug', 'shed', 'shed-two'),
    ];
    await expectEachFieldToCount(fields);
    await fields[5][1]();
    await expectTheFieldsToCoverTheBody(fields);
  });

  test('Notifications', async () => {
    await open(
      '/library/COL001/settings/notifications',
      '/library/:code/settings/notifications',
      <CollectionNotificationsPage />,
      {
        kind: 'LIBRARY',
        headline: 'Tool shed',
        allow_member_proposals: true,
        welcome_doc: 'oiueei/doc',
        digest_frequency: 'WEEKLY',
        language: 'en',
        email_note: 'Ring twice',
      }
    );
    expectWaiting();
    const fields = [
      flip('allow_member_proposals', () => byId('notifications-allow-proposals')),
      upload('welcome_doc', 'upload-notifications-welcome-doc', 'oiueei/doc'),
      choose(
        'digest_frequency',
        /ummar/,
        en.editCollection.digestMonthly,
        en.editCollection.digestWeekly
      ),
      choose('language', /Language/, 'Català', 'English'),
      text('email_note', 'notifications-email-note', 'Ring twice'),
    ];
    await expectEachFieldToCount(fields);
    await expectTheFieldsToCoverTheBody(fields);
  });

  const AVAILABILITY = [
    '/library/COL001/settings/availability',
    '/:kind/:code/settings/availability',
  ];

  test('Availability of a library', async () => {
    await open(...AVAILABILITY, <CollectionAvailabilityPage />, {
      kind: 'LIBRARY',
      headline: 'Tool shed',
      request_info: 'Bring ID',
      closed_dates: ['2099-12-25'],
      rental_durations: [7],
      rental_weekdays: [1],
      deposit_policy: 'Returned',
      lending_asks_contact: false,
      lending_asks_terms: false,
      welcome_doc: 'oiueei/doc',
    });
    expectWaiting();
    const fields = [
      text('request_info', 'availability-request-info', 'Bring ID'),
      text('closed_dates', 'availability-closed-dates', '25/12/2099', '26/12/2099'),
      choose('rental_durations', /Rental lengths/, /^2 weeks/, /^2 weeks/),
      weekday('rental_weekdays', 3),
      text('deposit_policy', 'availability-deposit-policy', 'Returned'),
      flip('lending_asks_contact', () => screen.getByLabelText(/Ask for a full contact/)),
      flip('lending_asks_terms', () => screen.getByLabelText(en.lendingTerms.switchLabel)),
    ];
    await expectEachFieldToCount(fields);
    await expectTheFieldsToCoverTheBody(fields);
  });

  test('Availability of a studio', async () => {
    await open(...AVAILABILITY, <CollectionAvailabilityPage />, {
      kind: 'STUDIO',
      headline: 'Bakery',
      request_info: '',
      closed_dates: [],
      rental_weekdays: [],
      reservation_asks_phone: false,
    });
    expectWaiting();
    await expectEachFieldToCount([
      flip('reservation_asks_phone', () =>
        screen.getByLabelText(en.reservation.asksPhoneOrderFull)
      ),
    ]);
  });

  const SHED = {
    kind: 'SHED',
    headline: 'Rooms',
    request_info: '',
    closed_dates: [],
    rental_weekdays: [0, 1],
    reservation_horizon_days: 60,
    reservation_max_active_per_member: 4,
    reservation_asks_phone: false,
    things_own_schedule: false,
  };

  test('Availability of a shed booked by day', async () => {
    await open(...AVAILABILITY, <CollectionAvailabilityPage />, {
      ...SHED,
      reservation_unit: 'DAY',
      reservation_max_days: 3,
    });
    expectWaiting();
    const fields = [
      weekday('rental_weekdays', 3),
      text('reservation_horizon_days', 'availability-reservation-horizon-days', '60', '61'),
      text('reservation_max_active_per_member', 'availability-reservation-max-active', '4', '5'),
      flip('reservation_asks_phone', () => screen.getByLabelText(/Ask for a contact phone/)),
      flip('things_own_schedule', () => byId('availability-things-own-schedule')),
      text('reservation_max_days', 'availability-reservation-max-days', '3', '4'),
      radio('reservation_unit', /By hour/, /By day/),
    ];
    // By hour with no hours is refused, which is its own reason: the unit goes last.
    await expectEachFieldToCount(fields.slice(0, -1));
    click(screen.getByRole('radio', { name: /By hour/ }));
    expect(saveButton()).toHaveAccessibleDescription(
      new RegExp(en.openingHours.requiredOnSave.slice(0, 20))
    );
    click(screen.getByRole('radio', { name: /By day/ }));
    expectWaiting();
    await expectTheFieldsToCoverTheBody([...fields, ['request_info'], ['closed_dates']]);
  });

  test('Availability of a shed booked by hour', async () => {
    const hours = { 0: [['10:00', '14:00']] };
    await open(...AVAILABILITY, <CollectionAvailabilityPage />, {
      ...SHED,
      reservation_unit: 'HOUR',
      reservation_min_minutes: 60,
      reservation_max_minutes: 180,
      opening_hours: hours,
    });
    expectWaiting();
    const retype = (value) => () => {
      const field = screen.getByRole('textbox', { name: /Weekly opening hours/ });
      change(field, JSON.stringify(value));
      fireEvent.blur(field);
    };
    await expectEachFieldToCount([
      text('reservation_min_minutes', 'availability-reservation-min-minutes', '60', '90'),
      text('reservation_max_minutes', 'availability-reservation-max-minutes', '180', '210'),
      ['opening_hours', retype({ 1: [['10:00', '14:00']] }), retype(hours)],
    ]);
  });

  test('My organisation, in a network', async () => {
    serve([
      [
        /\/point\/$/,
        {
          entity_name: 'Ateneu',
          logo: 'oiueei/logo',
          about: 'About us',
          contact: 'hola',
          address: 'Street 1',
          hours_note: 'Mornings',
          weekdays: [1],
          closed_dates: ['2099-12-25'],
          deposit_policy: 'Returned',
          request_info: 'Bring ID',
          email_note: 'Ring twice',
        },
      ],
      [/\/collections\/COL001\/$/, { code: 'COL001', headline: 'Network', mode: 'NETWORK' }],
    ]);
    mount('/library/COL001/organisation', '/library/:code/organisation', <OrganisationPage />);
    await screen.findByDisplayValue('Ateneu');
    await settle(apiFetch);
    expectWaiting();
    const fields = [
      text('entity_name', 'organisation-name', 'Ateneu'),
      upload('logo', 'upload-organisation-logo', 'oiueei/logo'),
      text('about', 'organisation-about', 'About us'),
      text('contact', 'organisation-contact', 'hola'),
      text('address', 'organisation-address', 'Street 1'),
      text('hours_note', 'organisation-hours', 'Mornings'),
      weekday('weekdays', 3),
      text('closed_dates', 'organisation-closed-dates', '25/12/2099', '26/12/2099'),
      text('deposit_policy', 'organisation-deposit-policy', 'Returned'),
      text('request_info', 'organisation-request-info', 'Bring ID'),
      text('email_note', 'organisation-email-note', 'Ring twice'),
    ];
    await expectEachFieldToCount(fields);
    await expectTheFieldsToCoverTheBody(fields, 'PUT');
  });
});

describe('the account’s forms wait until something differs', () => {
  test('My profile', async () => {
    serve([
      [
        /\/auth\/me\/$/,
        {
          name: 'Lili',
          headline: 'Hello',
          about: 'About me',
          photo: 'oiueei/me',
          notify_activity: true,
          notify_news: false,
          language: '',
          age_range: '',
          postal_code: '08001',
        },
      ],
    ]);
    mount('/me/edit', '/me/edit', <EditProfilePage />);
    await screen.findByDisplayValue('Lili');
    await settle(apiFetch);
    expectWaiting();
    const fields = [
      text('name', 'edit-profile-name', 'Lili'),
      text('headline', 'edit-profile-headline', 'Hello'),
      text('about', 'edit-profile-about', 'About me'),
      upload('photo', 'upload-edit-profile-photo', 'oiueei/me'),
      flip('notify_activity', () => byId('notify-activity')),
      flip('notify_news', () => byId('notify-news')),
      choose('language', /Language/, 'English', en.editProfile.languageAutomatic),
      choose(
        'age_range',
        new RegExp(en.communityProfile.ageLabel),
        en.ageRange.GEN_X,
        en.communityProfile.ageUnset
      ),
      text('postal_code', 'edit-profile-postal', '08001', '08039'),
    ];
    await expectEachFieldToCount(fields);
    await expectTheFieldsToCoverTheBody(fields, 'PUT');
  });

  test('the preferences of an email link stay on the page: what was saved is the new start', async () => {
    const calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        calls.push(options?.method);
        return answer({ notify_activity: true, notify_news: false });
      })
    );
    mount('/me/notifications/tok', '/me/notifications/:token', <NotificationsPage />);
    await screen.findByRole('button', { name: en.common.save });
    expectWaiting();
    await expectEachFieldToCount([
      flip('notify_activity', () => byId('notify-activity')),
      flip('notify_news', () => byId('notify-news')),
    ]);

    click(byId('notify-news'));
    click(saveButton());
    await screen.findByText(en.notifications.saved);
    await waitFor(expectWaiting);
    // Back to what was loaded is now a change.
    click(byId('notify-news'));
    expect(saveButton()).toBeEnabled();
    expect(calls.filter((method) => method === 'PATCH')).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
