import { useTranslation } from 'react-i18next';
import { TextArea, TextInput } from 'hds-react';

/**
 * The borrower's contact details a library may ask for: an explanation, then the four
 * fields, all required. Autocomplete only where the browser knows the answer (the name, the
 * street address, the phone), never for the identity document.
 */
export default function LendingContactFields({ values, errors, onChange }) {
  const { t } = useTranslation();
  const fieldProps = (field) => ({
    required: true,
    value: values[field],
    onChange: (e) => onChange(field, e.target.value),
    invalid: !!errors[field],
    errorText: errors[field] || undefined,
  });

  return (
    <>
      <div className="spacer-s" />
      <p>{t('lendingContact.intro')}</p>
      <div className="form-grid">
        <TextInput
          id="request-lending-full-name"
          autoComplete="name"
          maxLength={128}
          label={t('lendingContact.fullName')}
          helperText={t('lendingContact.fullNameHelp')}
          {...fieldProps('full_name')}
        />
        <TextArea
          id="request-lending-address"
          autoComplete="street-address"
          maxLength={256}
          label={t('lendingContact.address')}
          helperText={t('lendingContact.addressHelp')}
          {...fieldProps('address')}
        />
        <TextInput
          id="request-lending-phone"
          type="tel"
          autoComplete="tel"
          maxLength={32}
          label={t('lendingContact.phone')}
          {...fieldProps('phone')}
        />
        <TextInput
          id="request-lending-identity-document"
          autoComplete="off"
          maxLength={32}
          label={t('lendingContact.identityDocument')}
          helperText={t('lendingContact.identityDocumentHelp')}
          {...fieldProps('identity_document')}
        />
      </div>
    </>
  );
}
