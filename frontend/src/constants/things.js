/**
 * Shared constants for thing types used across the frontend.
 * Display labels are handled by i18n — use t('types.GIFT_THING') etc.
 */

/**
 * The longest note a request may carry (a reservation, an order, a shared thing's
 * booking): `BookingPeriod.project_note` (512), which the server caps the same.
 */
export const PROJECT_NOTE_MAX = 512;

/**
 * How many identical ones a shed's space has, as it goes to the server: a whole number
 * from 1 to 20, whatever is left in the field (empty, a decimal, out of range) —
 * `Thing.units`.
 */
export const clampUnits = (value) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(20, n) : 1;
};

/** Whether a thing of this kind of collection can have several identical ones: a shed's
 *  space (booked at the same time) and a library's thing (lent out at the same time). */
export const kindHasUnits = (kind) => kind === 'SHED' || kind === 'LIBRARY';

/** A price or a deposit times how many are asked for, written the way the amount came
 *  ("5.00" gives "30.00", "5" gives "30"): the total the request page shows. */
export const amountTimes = (value, count) => {
  const total = Number(value) * count;
  return String(value).includes('.') ? total.toFixed(2) : String(Math.round(total * 100) / 100);
};

// Types booked by date. RESERVE is date-based too (pickup date + duration), so
// its reserve button navigates to RequestThingPage like LEND/RENT.
export const DATE_TYPES = ['LEND_THING', 'RENT_THING', 'RESERVE_THING', 'ASSET_THING'];

// What can be paused: a thing with a calendar, and a thing made to order, whose day can
// fall in a pause (the server's `PAUSABLE_TYPES`).
export const PAUSABLE_TYPES = [...DATE_TYPES, 'ORDER_THING'];

// Booked by whoever uses it, with nobody to accept: a shed's space and a pool's shared
// thing (the server's `SELF_BOOKED_TYPES`). Confirmed at once, cancelled by whoever
// booked it or by the team before it starts.
export const SELF_BOOKED_TYPES = ['RESERVE_THING', 'ASSET_THING'];

/**
 * A pool's shared thing, as its form shows its rules: by days or by hours, the shortest
 * and longest booking in that unit (whole hours on the form, minutes on the server), how
 * many hours ahead at least and how many days ahead at most. `ASSET_LENGTHS` are the
 * form's bounds and the defaults a change of unit gives.
 */
export const ASSET_LENGTHS = {
  DAY: { min: 1, max: 30, defaults: [1, 3] },
  HOUR: { min: 1, max: 168, defaults: [1, 24] },
};
export const ASSET_NOTICE_BOUNDS = { min: 0, max: 168, fallback: 0 };
export const ASSET_HORIZON_BOUNDS = { min: 1, max: 365, fallback: 60 };

/** The server's lengths (days, or minutes by the hour) as the form shows them. */
export const assetLengthsFromServer = (unit, min, max) =>
  unit === 'HOUR'
    ? [Math.max(1, Math.round(min / 60)), Math.max(1, Math.round(max / 60))]
    : [min, max];

/** A new shared thing's rules on the form: by days, one to three, no notice, 60 days. */
export const DEFAULT_ASSET = { unit: 'DAY', min: 1, max: 3, notice: 0, horizon: 60 };

/** A shared thing's rules as the API sends them, as the form holds them. */
export const assetFromServer = (thing) => {
  const unit = thing.asset_unit || 'DAY';
  const [min, max] = assetLengthsFromServer(unit, thing.asset_min ?? 1, thing.asset_max ?? 3);
  return {
    unit,
    min,
    max,
    notice: thing.asset_notice_hours ?? 0,
    horizon: thing.asset_horizon_days ?? 60,
  };
};

/** What the form sends for a shared thing's rules. */
export const assetBody = (asset) => {
  const [min, max] = assetLengthsToServer(asset.unit, asset.min, asset.max);
  return {
    asset_unit: asset.unit,
    asset_min: min,
    asset_max: max,
    asset_notice_hours: asset.notice,
    asset_horizon_days: asset.horizon,
  };
};

/** And back: what the form sends (minutes by the hour). */
export const assetLengthsToServer = (unit, min, max) =>
  unit === 'HOUR' ? [min * 60, max * 60] : [min, max];

/** A studio's thing: how many days ahead it is ordered (0 to 365) and how many fit in
 *  one order (1 to 99), the server's `Thing.order_notice_days` / `order_max_quantity`. */
export const ORDER_NOTICE_BOUNDS = { min: 0, max: 365, fallback: 1 };
export const ORDER_MAX_BOUNDS = { min: 1, max: 99, fallback: 1 };

// A rental has a condition and a place like a loan does (and its availability, live,
// from the calendar), so RENT joins LEND here.
export const DETAIL_TYPES = [
  'GIFT_THING',
  'SELL_THING',
  'LEND_THING',
  'RENT_THING',
  'RESERVE_THING',
];

export const AVAILABILITY_VALUES = ['IMMEDIATE', 'NEXT_WEEK', 'END_OF_MONTH', 'NEXT_MONTH'];

export const CONDITION_VALUES = ['NEW', 'GOOD', 'FAIR', 'USED', 'WELL_USED', 'ALMOST_JUNK'];

// The verbs each kind of collection holds, the browser's copy of the server's
// `KIND_THING_TYPES`: a stall gives or sells, a library lends or rents out, a shed
// books. A collection's `allowed_thing_types` is always within its kind's.
export const KIND_THING_TYPES = {
  STALL: ['GIFT_THING', 'SELL_THING'],
  LIBRARY: ['LEND_THING', 'RENT_THING'],
  SHED: ['RESERVE_THING'],
  STUDIO: ['ORDER_THING'],
  POOL: ['ASSET_THING'],
  SWAP: ['SWAP_THING'],
};

// How each kind of collection may be run, the browser's copy of the server's
// `KIND_MODES`: the first one is what it is created as when nobody chooses. A kind
// with a single mode (a shed: one operator) has nothing to choose, and the create
// and edit forms show no mode at all.
export const KIND_MODES = {
  STALL: ['PROPRIETARY', 'COMMUNITY'],
  LIBRARY: ['PROPRIETARY', 'COMMUNITY', 'NETWORK'],
  SHED: ['PROPRIETARY'],
  STUDIO: ['PROPRIETARY'],
  POOL: ['PROPRIETARY'],
  SWAP: ['COMMUNITY'],
};

/**
 * Whether a price or a deposit is something to show. The API sends them as text
 * (`"0.00"`), and any non-empty text is truthy in JS, so a bare `thing.deposit &&`
 * showed "Deposit. 0.00 €". The rule is the one `deriveThingType` uses: only an
 * amount above zero counts; `null`, `""` and `"0.00"` do not. The forms do not use
 * it: a zero typed there is still seen and saved.
 */
export function hasAmount(value) {
  return Number(value) > 0;
}

/**
 * The verb a thing takes in a `kind` collection: it follows the price. A stall gives
 * (no price) or sells (a price), a library lends or rents out, a shed books. The
 * browser's copy of the server's `derive_thing_type`, used to decide what the form
 * shows and what the policy is asked about — the server puts the verb itself, and
 * the form never sends one.
 */
export function deriveThingType(kind, fee) {
  const [free, paid] = KIND_THING_TYPES[kind] || KIND_THING_TYPES.STALL;
  return paid && hasAmount(fee) ? paid : free;
}

/** The kind of collection a verb belongs to (`undefined` for none). */
export function kindOfThingType(type) {
  return Object.keys(KIND_THING_TYPES).find((kind) => KIND_THING_TYPES[kind].includes(type));
}

// The status tags' colours, under the keys of HDS's `TagTheme` (a key it does not
// know is ignored and the tag falls back to its default grey). Tokens wherever HDS has the colour; the amber pair
// (requested / pending questions) stays hex because HDS has no amber text
// colour of this contrast on a light amber ground.
export const TAG_THEMES = {
  taken: { '--background-color': '#fff4e5', '--color': '#b54708' },
  inactive: { '--background-color': 'var(--color-black-10)', '--color': 'var(--color-black-70)' },
  pending: { '--background-color': '#fff4e5', '--color': '#b54708' },
  // Owner-defined collection tags assigned to a thing — neutral bussi tint,
  // distinct from the amber status tags and grey inactive tag.
  custom: { '--background-color': 'var(--color-bus-light)', '--color': 'var(--color-bus)' },
  // "New" signal — summer yellow + black text, AA contrast,
  // warm rather than alarming.
  fresh: { '--background-color': 'var(--color-summer)', '--color': 'var(--color-black-90)' },
};
