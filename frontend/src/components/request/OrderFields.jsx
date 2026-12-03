import { useTranslation } from 'react-i18next';
import { DateInput, TextArea } from 'hds-react';
import BoundedNumberInput from '../BoundedNumberInput';
import { daysFromToday, isPickupBlocked, DISPLAY_DATE_FORMAT } from '../../utils/rental';
import hdsLang from '../../utils/hdsLang';
import { orderNoticeText } from '../../utils/orderNotice';

// How far ahead an order may be placed, whatever the thing's own notice: the server's
// `ORDER_HORIZON_DAYS`.
export const ORDER_HORIZON_DAYS = 365;

/**
 * An order of a studio's thing: how many (only when more than one fits in an order),
 * the day it is for and an optional note. The day goes from today plus the thing's
 * notice to a year ahead, and the days of its pause cannot be picked (`blockedPeriods`
 * is the thing's calendar, which for an order is only its pause). The server judges
 * all of it again.
 */
export default function OrderFields({
  thing,
  quantity,
  onQuantity,
  day,
  onDay,
  note,
  onNote,
  attempted,
  blockedPeriods,
}) {
  const { t, i18n } = useTranslation();
  const max = thing.order_max_quantity || 1;
  const notice = thing.order_notice_days ?? 0;

  return (
    <div className="summary-grid section-mt">
      {max > 1 && (
        <>
          <BoundedNumberInput
            id="order-quantity"
            label={t('request.orderQuantityLabel')}
            helperText={t('thingPage.orderMax', { count: max })}
            value={quantity}
            onChange={onQuantity}
            min={1}
            max={max}
            fallback={1}
          />
          <div className="spacer-xxxs" />
        </>
      )}
      <DateInput
        id="order-day"
        label={t('request.orderDayLabel')}
        helperText={orderNoticeText(t, notice)}
        value={day}
        onChange={(value) => onDay(value)}
        dateFormat={DISPLAY_DATE_FORMAT}
        language={hdsLang(i18n.language)}
        openButtonAriaLabel={t('datePicker.open')}
        selectButtonLabel={t('datePicker.select')}
        closeButtonLabel={t('datePicker.close')}
        required
        invalid={attempted && !day}
        errorText={attempted && !day ? t('request.orderDayRequired') : undefined}
        minDate={daysFromToday(notice)}
        maxDate={daysFromToday(ORDER_HORIZON_DAYS)}
        dateOutsideRangeErrorText={t('request.orderDayRange')}
        isDateDisabledBy={(date) => isPickupBlocked(date, blockedPeriods)}
        malformedDateErrorText={t('request.orderDayRange')}
      />
      <div className="spacer-xxxs" />
      <TextArea
        id="order-note"
        label={t('request.orderNoteLabel')}
        helperText={t('reservation.projectNoteHelper', { remaining: 512 - note.length })}
        maxLength={512}
        value={note}
        onChange={(e) => onNote(e.target.value)}
      />
    </div>
  );
}
