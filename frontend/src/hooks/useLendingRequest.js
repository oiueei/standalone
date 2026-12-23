import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// The details a library may ask a borrower for, in the order the form shows them.
export const LENDING_FIELDS = ['full_name', 'address', 'phone', 'identity_document'];

// The ids of the fields, which the form gives them and a press that finds one missing focuses.
export const LENDING_FIELD_IDS = {
  full_name: 'request-lending-full-name',
  address: 'request-lending-address',
  phone: 'request-lending-phone',
  identity_document: 'request-lending-identity-document',
};
export const TERMS_CHECKBOX_ID = 'request-accepts-terms';

// The short name each detail goes by in the sentence that says what is missing.
const FIELD_NAMES = {
  full_name: 'fullName',
  address: 'address',
  phone: 'phone',
  identity_document: 'identityDocument',
};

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
 * - `missing()`: the short names (`formWait.fields.*`) of what is still missing — the details
 *   in their order, then the box. The request page's button is disabled while there is any
 *   and says so above itself; it never takes a press to find out.
 * - `flagField(field)`: leaving a detail empty says so on that field, and only on it.
 * - `bodyFields()`: what the request body carries for them.
 * - `applyRefusal(data)`: paints a 400 about them on their own fields, in the reader's
 *   language; `true` when it did, so the caller shows no toast. A refusal about the terms
 *   with no box on the page is left to the caller (`false`).
 */
export default function useLendingRequest(thing) {
  const { t } = useTranslation();
  const [lending, setLending] = useState(EMPTY);
  const [lendingErrors, setLendingErrors] = useState({});
  const [acceptsTerms, setAcceptsTerms] = useState(false);
  const [termsError, setTermsError] = useState('');

  const asksLendingContact = !!thing?.collection_lending_asks_contact && isLoan(thing);
  // Its own field, not the collection menu's welcome document: the menu is only for the
  // group's curators and members, read through the collection, and the box has to show on
  // every route a loan can be asked from.
  const termsUrl = thing?.collection_lending_terms_url;
  const asksTerms = !!thing?.collection_lending_asks_terms && !!termsUrl && isLoan(thing);

  const setLendingField = (field, value) => {
    setLending((prev) => ({ ...prev, [field]: value }));
    setLendingErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const setTerms = (checked) => {
    setAcceptsTerms(checked);
    setTermsError('');
  };

  // What the request still lacks of this, by the short names of `formWait.fields`, in the
  // order the form shows them: the submit button waits while there is any, and says so.
  const missing = () => [
    ...(asksLendingContact
      ? LENDING_FIELDS.filter((field) => !lending[field].trim()).map((field) => FIELD_NAMES[field])
      : []),
    ...(asksTerms && !acceptsTerms ? ['acceptTerms'] : []),
  ];

  // Leaving a detail empty says so on that field (and on no other).
  const flagField = (field) => {
    if (!asksLendingContact || lending[field].trim()) return;
    setLendingErrors((prev) => ({ ...prev, [field]: t('lendingContact.fieldRequired') }));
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
      // With no box on the page there is nothing to say it on: the caller's toast says it,
      // so a press is never silent.
      if (!asksTerms) return false;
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
    missing,
    flagField,
    bodyFields,
    applyRefusal,
  };
}
