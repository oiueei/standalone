import { DateInput } from 'hds-react';
import { useTranslation } from 'react-i18next';
import { DISPLAY_DATE_FORMAT, displayToIso } from '../utils/rental';
import hdsLang from '../utils/hdsLang';
import sayErrorOnLeave from '../utils/sayErrorOnLeave';

/**
 * The app's only date field: HDS's `DateInput` with what every one of them needs.
 *
 * HDS shows one text (`malformedDateErrorText`) both for a date that does not exist and for
 * one `isDateDisabledBy` refuses, so the value decides which is true: not a date at all, or
 * `blockedErrorText` for a day that is one and cannot be picked. The way to write a date is
 * always said under the field, after whatever help the caller gives. An error left behind on
 * leaving the field is said aloud, and `aria-invalid` is stated both ways: left unsaid,
 * Safari reads an empty required field as «invalid data».
 */
export default function DateField({
  blockedErrorText,
  helperText,
  errorText,
  invalid,
  onBlur,
  ...props
}) {
  const { t, i18n } = useTranslation();
  const isDate = !!displayToIso(props.value);
  return (
    <DateInput
      {...props}
      dateFormat={DISPLAY_DATE_FORMAT}
      language={hdsLang(i18n.language)}
      openButtonAriaLabel={t('datePicker.open')}
      selectButtonLabel={t('datePicker.select')}
      closeButtonLabel={t('datePicker.close')}
      helperText={[helperText, t('datePicker.formatHint')].filter(Boolean).join(' ')}
      invalid={invalid}
      errorText={errorText}
      // HDS sets it to true itself over this while one of its own errors shows.
      aria-invalid={Boolean(invalid || errorText)}
      malformedDateErrorText={(isDate && blockedErrorText) || t('datePicker.malformed')}
      onBlur={(event) => {
        onBlur?.(event);
        sayErrorOnLeave(event);
      }}
    />
  );
}
