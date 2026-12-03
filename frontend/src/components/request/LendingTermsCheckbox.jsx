import { useTranslation } from 'react-i18next';
import { Checkbox } from 'hds-react';
import { TERMS_CHECKBOX_ID } from '../../hooks/useLendingRequest';

/**
 * The box a library that asks borrowers to accept its terms waits for, with a link to the
 * terms (its welcome document) in its label. `onChange` gets whether it is ticked.
 */
export default function LendingTermsCheckbox({ checked, onChange, errorText, termsUrl }) {
  const { t } = useTranslation();

  return (
    <Checkbox
      id={TERMS_CHECKBOX_ID}
      required
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      errorText={errorText || undefined}
      label={
        <>
          {t('lendingTerms.accept')} (
          <a
            href={termsUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${t('lendingTerms.read')}. ${t('common.opensInNewTab')}`}
          >
            {t('lendingTerms.read')}
          </a>
          )
        </>
      }
    />
  );
}
