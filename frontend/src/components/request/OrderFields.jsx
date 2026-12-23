import { useTranslation } from 'react-i18next';
import { DateInput, TextArea, TextInput } from 'hds-react';
import BoundedNumberInput from '../BoundedNumberInput';
import { daysFromToday, isPickupBlocked, DISPLAY_DATE_FORMAT } from '../../utils/rental';
import hdsLang from '../../utils/hdsLang';
import { orderNoticeText } from '../../utils/orderNotice';
import { PROJECT_NOTE_MAX } from '../../constants/things';

// How far ahead an order may be placed, whatever the thing's own notice: the server's
// `ORDER_HORIZON_DAYS`.
export const ORDER_HORIZON_DAYS = 365;

/**
 * An order of a studio's thing: how many (only when more than one fits in an order),
 * the day it is for and an optional note. The day goes from today plus the thing's
 * notice to a year ahead, and the days of its pause cannot be picked (`blockedPeriods`
 * is the thing's calendar, which for an order is only its pause). When the studio asks
 * for a contact phone (`asksPhone`) it is required, with a line on why it is asked and
 * when it is deleted. The server judges all of it again.
 */
export default function OrderFields({
  thing,
  quantity,
  onQuantity,
  day,
  onDay,
  note,
  onNote,
  asksPhone = false,
  phone = '',
  onPhone = () => {},
  phoneError = '',
  attempted,
  blockedPeriods,
}) {
  const { t, i18n } = useTranslation();
  const max = thing.order_max_quantity || 1;
  const notice = thing.order_notice_days ?? 0;
  // Left empty, the phone says it is needed; a server refusal (`phoneError`) takes its place.
  const phoneText =
    phoneError || (attempted && !phone.trim() ? t('request.orderPhoneRequired') : '');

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
      {asksPhone && (
        <>
          <div className="spacer-xxxs" />
          <TextInput
            id="order-phone"
            type="tel"
            autoComplete="tel"
            maxLength={32}
            label={t('request.orderPhoneLabel')}
            helperText={t('request.orderPhoneHelp')}
            value={phone}
            onChange={(e) => onPhone(e.target.value)}
            required
            invalid={!!phoneText}
            errorText={phoneText || undefined}
          />
        </>
      )}
      <div className="spacer-xxxs" />
      <TextArea
        id="order-note"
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
