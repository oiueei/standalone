import { useTranslation } from 'react-i18next';
import { Checkbox } from 'hds-react';
import { TERMS_CHECKBOX_ID } from '../../hooks/useLendingRequest';

/**
 * The box a library that asks borrowers to accept its terms waits for, with the link to the
 * terms (its welcome document) on a line of its own just above it: a link inside a `<label>`
 * is interactive content in the middle of the box's name, so the label is text alone.
 * `onChange` gets whether it is ticked.
 */
export default function LendingTermsCheckbox({ checked, onChange, errorText, termsUrl }) {
  const { t } = useTranslation();

  return (
    <>
      <p style={{ margin: 0 }}>
        <a
          href={termsUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t('lendingTerms.readLink')}. ${t('common.opensInNewTab')}`}
        >
          {t('lendingTerms.readLink')}
        </a>
      </p>
      <Checkbox
        id={TERMS_CHECKBOX_ID}
        required
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        errorText={errorText || undefined}
        label={t('lendingTerms.accept')}
      />
    </>
  );
}
