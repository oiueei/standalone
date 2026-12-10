import { useState } from 'react';
import { displayToIso, toISODate } from '../utils/rental';
import {
  formatStretch,
  hhmm,
  requestedStretch,
  stretchHours,
  stretchMeets,
} from '../utils/assetStretch';

const EMPTY = { startDate: '', days: null, startTime: '', endDate: '', endTime: '' };

/**
 * A booking of a pool's shared thing on the request page: what is chosen, the stretch it
 * makes and what that stretch meets on the members' calendar (`blockedPeriods`, the
 * `?for=request` one). Inert for any other kind of thing (`isAsset` false, no stretch).
 *
 * - `values` / `change(changes)`: what `AssetFields` shows and changes, dates in the
 *   display format; `days` is the thing's shortest length until one is chosen.
 * - `stretch`: `[start, end]` local `Date`s, or `null` while a choice is missing.
 * - `meets`: `stretchMeets` of it. `blocked`: it meets the reader's own booking or a
 *   waiting request, neither of which can be asked for. `holder`: the one other member's
 *   booking it meets, whom the request asks to give it up (`null` with none or several).
 * - `durationHours`: how long the stretch lasts, for `AssetFields`.
 * - `body(note)`: the request body (`start`, `end`, `note`), `YYYY-MM-DD` by days and
 *   `YYYY-MM-DDTHH:MM` by hours, or `null` while a choice is missing.
 * - `when`: the stretch in words, for the success notice; `null` without one.
 */
export default function useAssetRequest(thing, blockedPeriods) {
  const isAsset = thing?.type === 'ASSET_THING';
  const byHour = thing?.asset_unit === 'HOUR';
  const [chosen, setChosen] = useState(EMPTY);
  const change = (changes) => setChosen((current) => ({ ...current, ...changes }));
  const values = { ...chosen, days: chosen.days ?? thing?.asset_min };

  const stretch = isAsset
    ? requestedStretch(thing.asset_unit, {
        startIso: displayToIso(values.startDate),
        days: values.days,
        startTime: values.startTime,
        endIso: displayToIso(values.endDate),
        endTime: values.endTime,
      })
    : null;
  const meets = stretch ? stretchMeets(stretch, blockedPeriods) : null;
  // The reader's own booking or a waiting request comes first, and neither can be
  // asked for (the server refuses both).
  const blocked = !!meets && (meets.own || meets.asked);
  const holder = !blocked && meets?.held.length === 1 ? meets.held[0] : null;

  const iso = (d) => (byHour ? `${toISODate(d)}T${hhmm(d)}` : toISODate(d));
  const body = (note) =>
    stretch ? { start: iso(stretch[0]), end: iso(stretch[1]), note: note.trim() } : null;

  return {
    isAsset,
    values,
    change,
    stretch,
    meets,
    blocked,
    holder,
    durationHours: stretch ? stretchHours(stretch) : 0,
    body,
    when: stretch ? formatStretch(stretch, byHour) : null,
  };
}
