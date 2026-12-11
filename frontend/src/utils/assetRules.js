/**
 * A pool's shared thing's rules, in words: how long a booking may be, how far ahead it
 * has to be made and how far ahead it can be. The thing's card and page
 * (`ThingInfoRows`), the request form (`AssetFields`) and the refusal of a length
 * (`requestErrors.asset_length`) say them alike, each amount in the thing's own unit:
 * days by the day, hours and minutes by the hour ("1 hour", "1h 30min").
 */

/** A length in minutes, as the hourly reservation picker says it. */
export function durationLabel(t, totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return t('reservation.minutes', { count: minutes });
  if (minutes === 0) return t('reservation.hours', { count: hours });
  return t('reservation.hoursAndMinutes', { hours, minutes });
}

/** An amount of a shared thing's unit: days by the day, minutes by the hour. */
export function assetAmount(t, unit, value) {
  return unit === 'HOUR' ? durationLabel(t, value) : t('thingPage.assetDays', { count: value });
}

/** "From 1 hour to 24 hours per booking", or "2 days per booking" when there is one. */
export function assetLengthText(t, thing) {
  const min = thing.asset_min || 1;
  const max = thing.asset_max || min;
  if (min === max) {
    return t('thingPage.assetLengthExact', { length: assetAmount(t, thing.asset_unit, min) });
  }
  return t('thingPage.assetLength', {
    min: assetAmount(t, thing.asset_unit, min),
    max: assetAmount(t, thing.asset_unit, max),
  });
}

/** The thing's rules as sentences: its length, its notice (only when there is one) and
 *  its horizon. */
export function assetRuleTexts(t, thing) {
  const texts = [assetLengthText(t, thing)];
  if (thing.asset_notice_hours > 0) {
    texts.push(t('thingPage.assetNotice', { count: thing.asset_notice_hours }));
  }
  texts.push(t('thingPage.assetHorizon', { count: thing.asset_horizon_days || 60 }));
  return texts;
}

/** The refusal of a length, with the server's `{min, max, unit}` in words; `null` for
 *  any other refusal. */
export function assetLengthError(t, data) {
  if (data?.code !== 'asset_length' || !data.params) return null;
  const { min, max, unit } = data.params;
  return t('requestErrors.asset_length', {
    min: assetAmount(t, unit, min),
    max: assetAmount(t, unit, max),
  });
}
