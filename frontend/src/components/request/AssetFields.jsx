import StatusRegion from '../StatusRegion';
import AssetOverlapNotice from './AssetOverlapNotice';
import { useTranslation } from 'react-i18next';
import { DateInput, Select, TextArea } from 'hds-react';
import BoundedNumberInput from '../BoundedNumberInput';
import { daysFromToday, DISPLAY_DATE_FORMAT } from '../../utils/rental';
import { HALF_HOURS } from '../../utils/assetStretch';
import hdsLang from '../../utils/hdsLang';
import { PROJECT_NOTE_MAX } from '../../constants/things';
import { assetRuleTexts } from '../../utils/assetRules';

/**
 * A booking of a pool's shared thing. By days: the first day and how many (the thing's
 * shortest to longest). By hours: a start and an end, each a day and a time on the
 * half-hour grid, so a booking may run from a Friday evening to the Saturday morning;
 * how long it lasts is said as it is chosen. Days go from today to the thing's horizon;
 * under the dates, the thing's rules in one line (its length, its notice, its horizon);
 * the server judges the notice, the lengths and the overlaps again. An optional note
 * closes it.
 */
export default function AssetFields({
  thing,
  values,
  onChange,
  attempted,
  durationHours,
  note,
  onNote,
  overlap,
}) {
  const { t, i18n } = useTranslation();
  const byHour = thing.asset_unit === 'HOUR';
  const horizon = daysFromToday(thing.asset_horizon_days || 60);
  const times = HALF_HOURS.map((value) => ({ label: value, value }));
  const dateProps = {
    dateFormat: DISPLAY_DATE_FORMAT,
    language: hdsLang(i18n.language),
    openButtonAriaLabel: t('datePicker.open'),
    selectButtonLabel: t('datePicker.select'),
    closeButtonLabel: t('datePicker.close'),
    minDate: daysFromToday(0),
    dateOutsideRangeErrorText: t('request.assetDayRange', { days: thing.asset_horizon_days || 60 }),
    malformedDateErrorText: t('request.assetDayRange', { days: thing.asset_horizon_days || 60 }),
  };
  const timeSelect = (id, label, value, key) => (
    <Select
      id={id}
      texts={{
        label,
        language: hdsLang(i18n.language),
        placeholder: t('reservation.startTimePlaceholder'),
        error: attempted && !value ? t('request.assetTimeRequired') : undefined,
      }}
      options={times}
      value={times.filter((o) => o.value === value)}
      onChange={(sel) => onChange({ [key]: sel.length > 0 ? sel[0].value : '' })}
      required
      invalid={attempted && !value}
    />
  );

  return (
    <div className="summary-grid section-mt">
      <DateInput
        id="asset-start-date"
        label={t(byHour ? 'request.assetStartLabel' : 'request.assetFirstDayLabel')}
        value={values.startDate}
        onChange={(value) => onChange({ startDate: value })}
        required
        invalid={attempted && !values.startDate}
        errorText={attempted && !values.startDate ? t('request.startRequired') : undefined}
        maxDate={horizon}
        {...dateProps}
      />
      {byHour ? (
        <>
          {timeSelect(
            'asset-start-time',
            t('request.assetStartTimeLabel'),
            values.startTime,
            'startTime'
          )}
          <div className="spacer-xxxs" />
          <DateInput
            id="asset-end-date"
            label={t('request.assetEndLabel')}
            value={values.endDate}
            onChange={(value) => onChange({ endDate: value })}
            required
            invalid={attempted && !values.endDate}
            errorText={attempted && !values.endDate ? t('request.endRequired') : undefined}
            maxDate={daysFromToday((thing.asset_horizon_days || 60) + 8)}
            {...dateProps}
          />
          {timeSelect('asset-end-time', t('request.assetEndTimeLabel'), values.endTime, 'endTime')}
          {durationHours > 0 && (
            <p className="text-muted text-muted--flush">
              {t('request.assetDuration', { hours: durationHours })}
            </p>
          )}
        </>
      ) : (
        <BoundedNumberInput
          id="asset-days"
          label={t('request.assetDaysLabel')}
          value={values.days}
          onChange={(days) => onChange({ days })}
          min={thing.asset_min || 1}
          max={thing.asset_max || 1}
          fallback={thing.asset_min || 1}
        />
      )}
      {/* The thing's rules, as its page says them, so they are not learnt from refusals. */}
      <p className="text-muted text-muted--flush">{assetRuleTexts(t, thing).join(' · ')}</p>
      {/* What the stretch meets, right under the hours that cause it and before the note. The
          region is there from the first paint, so the notice is announced when it arrives. */}
      <StatusRegion>{overlap && <AssetOverlapNotice {...overlap} />}</StatusRegion>
      <div className="spacer-xxxs" />
      <TextArea
        id="asset-note"
        label={t('request.orderNoteLabel')}
        helperText={t('reservation.projectNoteHelper', {
          remaining: PROJECT_NOTE_MAX - note.length,
        })}
        maxLength={PROJECT_NOTE_MAX}
        value={note}
        onChange={(e) => onNote(e.target.value)}
      />
    </div>
  );
}
