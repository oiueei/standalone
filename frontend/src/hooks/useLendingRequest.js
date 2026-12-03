import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// The details a library may ask a borrower for, in the order the form shows them.
export const LENDING_FIELDS = ['full_name', 'address', 'phone', 'identity_document'];

const EMPTY = { full_name: '', address: '', phone: '', identity_document: '' };
const isLoan = (thing) => thing?.type === 'LEND_THING' || thing?.type === 'RENT_THING';

/**
 * What a library may ask of whoever borrows from it, on the request page: the four contact
 * details and the tick on its terms. Held in the page's state only — nothing is kept in the
 * browser, and a new visit starts empty and unticked.
 *
 * - `asksLendingContact`: a loan or rental of a library that asks for the contact details.
 * - `asksTerms`: a loan or rental of a library that asks for its terms to be accepted and has
 *   a welcome document to link (`termsUrl`).
 * - `bodyFields()`: what the request body carries for them.
 * - `applyRefusal(data)`: paints a 400 about them on their own fields, in the reader's
 *   language; `true` when it did, so the caller shows no toast.
 */
export default function useLendingRequest(thing) {
  const { t } = useTranslation();
  const [lending, setLending] = useState(EMPTY);
  const [lendingErrors, setLendingErrors] = useState({});
  const [acceptsTerms, setAcceptsTerms] = useState(false);
  const [termsError, setTermsError] = useState('');

  const asksLendingContact = !!thing?.collection_lending_asks_contact && isLoan(thing);
  const lendingComplete = LENDING_FIELDS.every((field) => lending[field].trim());
  const termsUrl = thing?.collection_menu?.welcome_doc_url;
  const asksTerms = !!thing?.collection_lending_asks_terms && !!termsUrl && isLoan(thing);

  const setLendingField = (field, value) => {
    setLending((prev) => ({ ...prev, [field]: value }));
    setLendingErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const setTerms = (checked) => {
    setAcceptsTerms(checked);
    setTermsError('');
  };

  const bodyFields = () => ({
    ...(asksLendingContact
      ? {
          lending_contact: Object.fromEntries(
            LENDING_FIELDS.map((field) => [field, lending[field].trim()])
          ),
        }
      : {}),
    ...(asksTerms ? { accepts_terms: true } : {}),
  });

  const applyRefusal = (data) => {
    if (data?.code === 'terms_required' || data?.accepts_terms) {
      // The unticked box says so on the box, in the reader's language.
      setTermsError(t('requestErrors.terms_required'));
      return true;
    }
    if (data?.lending_contact && typeof data.lending_contact === 'object') {
      // Each refused detail says so in its own field, in the reader's language (the server's
      // English is only the fallback).
      const message = t(
        data.code === 'lending_contact_required'
          ? 'requestErrors.lending_contact_required'
          : 'requestErrors.lending_contact_invalid'
      );
      setLendingErrors(
        Object.fromEntries(
          LENDING_FIELDS.filter((field) => data.lending_contact[field]).map((field) => [
            field,
            message,
          ])
        )
      );
      return true;
    }
    return false;
  };

  return {
    lending,
    lendingErrors,
    setLendingField,
    acceptsTerms,
    termsError,
    setTerms,
    termsUrl,
    asksLendingContact,
    asksTerms,
    lendingComplete,
    bodyFields,
    applyRefusal,
  };
}
