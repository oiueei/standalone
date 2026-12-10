import { renderHook, act } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import useAssetRequest from './useAssetRequest';

const DRONE = { code: 'DRN001', type: 'ASSET_THING', asset_unit: 'DAY', asset_min: 2 };
const VAN = { code: 'VAN001', type: 'ASSET_THING', asset_unit: 'HOUR', asset_min: 60 };

const hook = (thing, calendar = []) => renderHook(() => useAssetRequest(thing, calendar));

describe('a shared thing’s request', () => {
  test('is nothing for any other kind of thing, whatever is chosen', () => {
    // Every thing carries the shared fields' defaults (`ASSET_FIELD_DEFAULTS`).
    const view = hook({ code: 'BIKE01', type: 'LEND_THING', asset_unit: 'DAY', asset_min: 1 });
    act(() => view.result.current.change({ startDate: '10/01/2027', days: 2 }));

    expect(view.result.current.isAsset).toBe(false);
    expect(view.result.current.stretch).toBeNull();
    expect(view.result.current.body('')).toBeNull();
    expect(view.result.current.when).toBeNull();
  });

  test('by days, until a length is chosen the shortest one is what is asked for', () => {
    const view = hook(DRONE);
    act(() => view.result.current.change({ startDate: '10/01/2027' }));

    expect(view.result.current.values.days).toBe(2);
    expect(view.result.current.body(' Moving house ')).toEqual({
      start: '2027-01-10',
      end: '2027-01-12',
      note: 'Moving house',
    });
    expect(view.result.current.when).toBe('10/01/2027 — 11/01/2027');
  });

  test('by hours, nothing is asked for while the end is missing', () => {
    const view = hook(VAN);
    act(() => view.result.current.change({ startDate: '08/01/2027', startTime: '18:00' }));

    expect(view.result.current.body('')).toBeNull();
    expect(view.result.current.durationHours).toBe(0);
    expect(view.result.current.when).toBeNull();
  });

  test('by hours, the stretch is said with both days and times', () => {
    const view = hook(VAN);
    act(() =>
      view.result.current.change({
        startDate: '08/01/2027',
        startTime: '18:00',
        endDate: '09/01/2027',
        endTime: '10:00',
      })
    );

    expect(view.result.current.when).toBe('08/01/2027 18:00 → 09/01/2027 10:00');
    expect(view.result.current.body('')).toEqual({
      start: '2027-01-08T18:00',
      end: '2027-01-09T10:00',
      note: '',
    });
  });
});
