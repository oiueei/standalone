import { useTranslation } from 'react-i18next';
import FieldNotice from './FieldNotice';

// The example is a code sample, not UI copy: the keys are the language codes the
// server accepts and the values illustrate what a Spanish/Catalan owner writes,
// so it reads the same whatever language the form itself is in.
const EXAMPLE = '{"es": "Las cosas de mamá", "ca": "Les coses de mama"}';

/**
 * The notice, open under the field group, that tells an owner they may write one text
 * per language. Rendered under the description in the thing/collection forms
 * (`variant="text"`, covering headline *and* description) and under the profile's About.
 * The fields it covers point at it with `aria-describedby={id}`; closing it takes the
 * focus to `fieldId`.
 *
 * Deliberately one notice per field group rather than one per input: the trick is a
 * single idea, and DESIGN §3 says remove what isn't necessary.
 *
 * Props: `id` (the notice's id), `fieldId` (where the focus goes when it is closed),
 * `variant` (`text` | `policy` | `requestInfo` | `emailNote` | `bio`). `policy` is the
 * deposit policy on the network point's page — its own variant rather than reusing
 * `text`, since that hint specifically names "the title or the description" and a
 * deposit policy is neither. `requestInfo` (Collection.request_info, shown on
 * RequestThingPage for every verb) and `emailNote` (Collection.email_note, the owner's
 * note in the two requester emails) are the same shape again, and so is `bio`, a
 * person's own headline and About on the profile form.
 */

const VARIANT_KEYS = {
  text: { hint: 'localized.hint', infoBody: 'localized.infoBody', example: EXAMPLE },
  policy: { hint: 'localized.policyHint', infoBody: 'localized.policyInfoBody', example: EXAMPLE },
  requestInfo: {
    hint: 'localized.requestInfoHint',
    infoBody: 'localized.requestInfoInfoBody',
    example: EXAMPLE,
  },
  bio: { hint: 'localized.bioHint', infoBody: 'localized.bioInfoBody', example: EXAMPLE },
  emailNote: {
    hint: 'localized.emailNoteHint',
    infoBody: 'localized.emailNoteInfoBody',
    example: EXAMPLE,
  },
};

export default function LocalizedInfo({ id, fieldId, variant = 'text' }) {
  const { t } = useTranslation();
  const keys = VARIANT_KEYS[variant];

  return (
    <FieldNotice id={id} fieldId={fieldId} label={t('localized.infoTitle')} rich>
      <p>{t(keys.hint)}</p>
      <p>{t(keys.infoBody)}</p>
      <code className="localized-example">{keys.example}</code>
      <p>{t('localized.infoFallback')}</p>
    </FieldNotice>
  );
}
