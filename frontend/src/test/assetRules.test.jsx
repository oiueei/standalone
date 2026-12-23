import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import i18n from 'i18next';
import en from '../i18n/locales/en.json';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import ThingInfoRows from '../components/ThingInfoRows';
import AssetFields from '../components/request/AssetFields';
import RequestThingPage from '../pages/RequestThingPage';
import { assetLengthError } from '../utils/assetRules';

/**
 * A pool's shared thing says its rules before anyone books it: how long a booking may
 * be, how far ahead it has to be made (only when it has to) and how far ahead it can
 * be — on its card and page, and in one line under the request's dates. A refusal of a
 * length names the lengths, in the thing's unit and in words, never in raw minutes.
 */
const DRONE = {
  code: 'DRN001',
  type: 'ASSET_THING',
  headline: 'Drone',
  asset_unit: 'DAY',
  asset_min: 1,
  asset_max: 3,
  asset_notice_hours: 0,
  asset_horizon_days: 60,
};
const VAN = {
  ...DRONE,
  code: 'VAN001',
  headline: 'Van',
  asset_unit: 'HOUR',
  asset_min: 60,
  asset_max: 1440,
  asset_notice_hours: 2,
};

const rows = (thing) => {
  const { container } = render(<ThingInfoRows thing={thing} hideType />);
  return [...container.querySelectorAll('.thing-card-info-row')].map((row) => row.textContent);
};

afterEach(async () => {
  // Unmounted first: a language change re-renders whatever is still on screen.
  cleanup();
  await i18n.changeLanguage('en');
});

describe('the rows of a shared thing', () => {
  test('by days: its lengths in days and its horizon, and no notice row without one', () => {
    expect(rows(DRONE)).toEqual(['From 1 day to 3 days per booking', 'Up to 60 days ahead']);
  });

  test('by hours: its lengths in hours, its notice and its horizon', () => {
    expect(rows(VAN)).toEqual([
      'From 1 hour to 24 hours per booking',
      'Book it at least 2 hours ahead',
      'Up to 60 days ahead',
    ]);
  });

  test('a length of hours and minutes is said as the hourly picker says it', () => {
    expect(rows({ ...VAN, asset_min: 30, asset_max: 90 })[0]).toBe(
      'From 30 minutes to 1h 30min per booking'
    );
  });

  test('one length only: said once', () => {
    expect(rows({ ...DRONE, asset_min: 2, asset_max: 2 })[0]).toBe('2 days per booking');
  });

  test('one hour of notice and one day ahead, in the singular', () => {
    expect(rows({ ...VAN, asset_notice_hours: 1, asset_horizon_days: 1 }).slice(1)).toEqual([
      'Book it at least 1 hour ahead',
      'Up to 1 day ahead',
    ]);
  });

  test('in Spanish', async () => {
    await i18n.changeLanguage('es');

    expect(rows(VAN)).toEqual([
      'De 1 hora a 24 horas por reserva',
      'Resérvala con al menos 2 horas de margen',
      'Hasta 60 días vista',
    ]);
  });

  test('another kind of thing has none of them', () => {
    expect(rows({ ...DRONE, type: 'LEND_THING' })).not.toContain('Up to 60 days ahead');
  });
});

describe('the request form of a shared thing', () => {
  const renderFields = (thing) =>
    render(
      <AssetFields
        thing={thing}
        values={{ startDate: '', days: thing.asset_min, startTime: '', endDate: '', endTime: '' }}
        onChange={() => {}}
        attempted={false}
        durationHours={0}
        note=""
        onNote={() => {}}
      />
    );

  test('says the same rules in one line under the dates', () => {
    renderFields(VAN);

    expect(
      screen.getByText(
        'From 1 hour to 24 hours per booking · Book it at least 2 hours ahead · Up to 60 days ahead'
      )
    ).toHaveClass('text-muted');
  });

  test('by days, without notice, two of them', () => {
    renderFields(DRONE);

    expect(
      screen.getByText('From 1 day to 3 days per booking · Up to 60 days ahead')
    ).toBeInTheDocument();
  });
});

describe('a day out of reach names how far the thing can be booked', () => {
  test('the date picker’s error carries the horizon', () => {
    expect(i18n.t('request.assetDayRange', { days: 60 })).toBe(
      'Choose a day between today and 60 days from now.'
    );
  });
});

describe('a refused length is said in words', () => {
  test('minutes become hours and minutes, never a raw number', () => {
    const text = assetLengthError(i18n.t.bind(i18n), {
      code: 'asset_length',
      params: { min: 60, max: 90, unit: 'HOUR' },
    });

    expect(text).toBe('Book it for 1 hour to 1h 30min.');
    expect(text).not.toMatch(/\b60\b|\b90\b/);
  });

  test('days stay days', () => {
    expect(
      assetLengthError(i18n.t.bind(i18n), {
        code: 'asset_length',
        params: { min: 1, max: 3, unit: 'DAY' },
      })
    ).toBe('Book it for 1 day to 3 days.');
  });

  test('any other refusal is not this one', () => {
    expect(assetLengthError(i18n.t.bind(i18n), { code: 'asset_too_far' })).toBeNull();
  });

  describe('on the request page', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2027, 0, 6, 12, 0, 0));
      localStorage.setItem('userCode', 'LELE01');
    });
    afterEach(() => vi.useRealTimers());

    test('the toast names the lengths of the thing', async () => {
      const respond = (data, ok, status) => ({
        ok,
        status,
        json: () => Promise.resolve(data),
        clone() {
          return respond(data, ok, status);
        },
      });
      apiFetch.mockImplementation((url, opts = {}) => {
        if (/\/request\/$/.test(url) && opts.method === 'POST')
          return Promise.resolve(
            respond(
              {
                error: "That length isn't allowed for this thing.",
                code: 'asset_length',
                params: { min: 1, max: 3, unit: 'DAY' },
              },
              false,
              400
            )
          );
        if (/\/calendar\//.test(url)) return Promise.resolve(respond([], true, 200));
        if (/\/things\/[^/]+\/(\?.*)?$/.test(url))
          return Promise.resolve(
            respond(
              {
                ...DRONE,
                description: '',
                collection_code: 'POOL01',
                collection_kind: 'POOL',
                collection_allowed_thing_types: ['ASSET_THING'],
                units: 1,
              },
              true,
              200
            )
          );
        return Promise.resolve(respond({}, true, 200));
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

      const input = container.querySelector('#asset-start-date');
      fireEvent.change(input, { target: { value: '10/01/2027' } });
      fireEvent.blur(input);
      fireEvent.click(screen.getByRole('button', { name: en.thingCard.action.ASSET_THING }));

      expect((await screen.findAllByText('Book it for 1 day to 3 days.')).length).toBeGreaterThan(
        0
      );
    });
  });
});
