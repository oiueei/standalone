import { useTranslation } from 'react-i18next';
import { DateInput } from 'hds-react';
import hdsLang from '../../utils/hdsLang';
import OptionPicker from '../OptionPicker';
import StatusRegion from '../StatusRegion';
import {
  isoToDisplay,
  displayToIso,
  derivedReturnDate,
  daysFromToday,
  startOfToday,
  reservationHorizonDays,
  reservationMaxDays,
  DISPLAY_DATE_FORMAT,
} from '../../utils/rental';

/**
 * A reservation by the day: a pickup date and, when the collection allows more
 * than one day, a length of 1..`reservation_max_days`. `children` is the project
 * note, which sits last inside the same block.
 *
 * `onDuration` receives the chosen length (`''` when it is cleared); the page
 * clears the pickup date with it, since the dates that are open depend on it.
 */
export default function DayReservationFields({
  thing,
  chosenDuration,
  onDuration,
  startDate,
  onStartDate,
  attempted,
  pickupDisabled,
  children,
}) {
  const { t, i18n } = useTranslation();
  // The Select is omitted (length fixed to 1) when the collection caps it at 1.
  const reservationMax = reservationMaxDays(thing);
  const reservationLengths = Array.from({ length: reservationMax }, (_, i) => i + 1);
  const horizonDays = reservationHorizonDays(thing);

  return (
    <div className="summary-grid section-mt">
      {reservationMax > 1 && (
        <>
          <OptionPicker
            idPrefix="reservation-duration"
            name="reservation-duration"
            label={t('reservation.durationLabel')}
            placeholder={t('rental.chooseDurationPlaceholder')}
            options={reservationLengths.map((d) => ({
              label: t('reservation.days', { count: d }),
              value: String(d),
            }))}
            value={chosenDuration}
            onChange={onDuration}
            errorText={attempted && !chosenDuration ? t('rental.durationRequired') : undefined}
          />
          <div className="spacer-xxxs" />
        </>
      )}
      <DateInput
        id="reservation-pickup-date"
        // With a one-day cap there is no span to start: it is just the day.
        label={t(
          reservationMax === 1 ? 'reservation.pickupLabelSingle' : 'reservation.pickupLabel'
        )}
        helperText={t(
          chosenDuration ? 'reservation.pickupHelper' : 'reservation.pickupNeedsDuration'
        )}
        value={startDate}
        onChange={(value) => onStartDate(value)}
        dateFormat={DISPLAY_DATE_FORMAT}
        language={hdsLang(i18n.language)}
        openButtonAriaLabel={t('datePicker.open')}
        selectButtonLabel={t('datePicker.select')}
        closeButtonLabel={t('datePicker.close')}
        required
        disabled={!chosenDuration}
        invalid={attempted && !startDate}
        errorText={attempted && !startDate ? t('request.startRequired') : undefined}
        minDate={startOfToday()}
        maxDate={daysFromToday(horizonDays)}
        dateOutsideRangeErrorText={t('reservation.dateRange', { days: horizonDays })}
        isDateDisabledBy={pickupDisabled}
        malformedDateErrorText={t('request.dateOverlap')}
      />
      {/* The span the member is about to book, once both parts are set — the reservation
          auto-confirms, so there is no owner step that would catch a wrong end date. Shown
          only when the length is more than a day (a 1-day slot IS the pickup date). In a live
          region that exists from the start, so choosing the day reads the span back. */}
      <StatusRegion>
        {Number(chosenDuration) > 1 && displayToIso(startDate) && (
          <p className="thing-card-meta" style={{ marginTop: 'var(--spacing-2-xs)' }}>
            {t('reservation.dateSummary', {
              start: startDate,
              end: isoToDisplay(
                derivedReturnDate(displayToIso(startDate), Number(chosenDuration) - 1)
              ),
            })}
          </p>
        )}
      </StatusRegion>
      <div className="spacer-xxxs" />
      {children}
    </div>
  );
}
