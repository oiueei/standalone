import { useState } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { TextInput, TextArea, Button } from 'hds-react';
import { apiFetch, extractApiError } from '../services/api';
import PageLayout from '../components/PageLayout';
import CollectionForm from '../components/CollectionForm';
import CollectionModeField from '../components/CollectionModeField';
import useCapabilities, { useCapabilitiesSettled, isOfferable } from '../hooks/useCapabilities';
import LoadingSpinner from '../components/LoadingSpinner';
import FieldNotice from '../components/FieldNotice';
import { localizedCounter, localizedHelper } from '../utils/localized';
import Toast from '../components/Toast';
import ButtonWaitReason from '../components/ButtonWaitReason';
import { missingReason } from '../utils/missingFields';
import useTheeeme from '../hooks/useTheeeme';
import ApprovalNotice from '../components/ApprovalNotice';
import { collectionPath, kindOfPrefix } from '../utils/collectionPath';
import { allowedVerbsFor } from '../utils/collectionKind';
import { KIND_MODES } from '../constants/things';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { uiLanguage } from '../utils/uiLanguage';
import sayErrorOnLeave from '../utils/sayErrorOnLeave';

// A code sample the owner copies: the keys are the language codes the server accepts, so it
// reads the same in whatever language the form is in.
const TEXT_EXAMPLE = '{"es": "Las cosas de mamá", "ca": "Les coses de mama"}';

/**
 * `/stall/new`, `/library/new` and `/shed/new`: the form for the kind named by the
 * address, which is chosen at `/new` and never changes afterwards. An account the
 * deployment's policy does not give that kind to sees the same "needs approval"
 * line as the chooser, and no form: filling one in would end in a refusal.
 *
 * The form is short on purpose: title, description, mode (with the members' price switch
 * for a community), visibility. Everything else is the model's default and has its own
 * settings page once the collection exists.
 */
export default function CreateCollectionPage() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { capabilities, settled } = useCapabilitiesSettled();
  const kind = kindOfPrefix(pathname.split('/')[1]);
  if (!kind) return <Navigate to="/new" replace />;
  // Until the deployment has answered, neither form nor notice: showing the form
  // first and swapping it for the notice would throw away what was typed. A failed
  // answer is `null` and settles open, as everywhere else.
  if (!settled) return <LoadingSpinner />;
  if (!isOfferable(capabilities, 'collection_kinds', kind)) {
    return (
      <PageLayout
        title={t(`kinds.${kind}.create`)}
        backTo="/new"
        backLabel={t('createCollection.pageTitle')}
      >
        <ApprovalNotice
          kind="collection_kinds"
          catalogue={[{ value: kind, label: t(`kinds.${kind}.long`) }]}
        />
      </PageLayout>
    );
  }
  return <CreateCollectionForm kind={kind} />;
}

function CreateCollectionForm({ kind }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  useDocumentTitle(t('titles.newCollection'));
  const location = useLocation();
  const backPath = location.state?.backPath || '/';
  const backLabel = location.state?.backLabel || t('common.home');
  const { btnStyle } = useTheeeme();

  const [headline, setHeadline] = useState('');
  const [description, setDescription] = useState('');
  const ALL_MODE_OPTIONS = [
    {
      label: t('createCollection.modeProprietaryFull'),
      value: 'PROPRIETARY',
    },
    {
      label: t('createCollection.modeCommunityFull'),
      value: 'COMMUNITY',
    },
    {
      label: t('createCollection.modeNetworkFull'),
      value: 'NETWORK',
    },
  ];
  // Both modes upstream. A deployment that withholds one drops it from the
  // group rather than disabling it — an unchoosable radio is noise — and
  // ApprovalNotice below is what says it exists and where to ask for it.
  const capabilities = useCapabilities();
  // The modes the kind may be run in (`KIND_MODES`): a shed is always PROPRIETARY —
  // an operator runs the premises — so it has no mode to choose; a stall and a
  // library choose, a network is a way for a library only, and the deployment may
  // narrow the choice.
  const kindModes = KIND_MODES[kind];
  const choosesMode = kindModes.length > 1;
  const KIND_MODE_OPTIONS = ALL_MODE_OPTIONS.filter((opt) => kindModes.includes(opt.value));
  const MODE_OPTIONS = KIND_MODE_OPTIONS.filter((opt) =>
    isOfferable(capabilities, 'collection_modes', opt.value)
  );

  // The mode the form starts in is the first one the deployment offers (PROPRIETARY
  // unless it withholds it), so the visibility below starts from the mode that is really
  // selected and not from a constant.
  const [mode, setMode] = useState(
    choosesMode ? (MODE_OPTIONS[0]?.value ?? kindModes[0]) : kindModes[0]
  );
  // A group someone runs (proprietary, a network, a shed) starts public: whoever creates
  // it sees this switch, and it is the team that publishes. A community starts private.
  const [visibility, setVisibility] = useState(mode === 'COMMUNITY' ? 'PRIVATE' : 'PUBLIC');
  // Whether the switch was ever pressed, so a change of mode never undoes that choice.
  const [visibilityTouched, setVisibilityTouched] = useState(false);
  const chooseVisibility = (value) => {
    setVisibilityTouched(true);
    setVisibility(value);
  };
  // Whether the members of a COMMUNITY stall or library may set a price: on, both of
  // the kind's verbs; off, only the free one.
  const [membersPrice, setMembersPrice] = useState(true);
  // The group's emails speak the owner's own interface language; each member's own
  // preference still wins over it, and the Notifications page changes it.
  const language = uiLanguage(i18n);

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  const handleModeChange = (newMode) => {
    if (newMode === mode) return;
    setMode(newMode);
    // Community goes private every time: whoever contributes to a group is never shown
    // whether it is public, so a group of families must not become readable by anyone
    // without its members knowing, and private is the safe direction. A group someone
    // runs goes public only while the switch has not been pressed: it used to turn itself
    // back on after the curator had switched it off, and a choice made here is never undone.
    // The server takes the same view when no visibility is sent
    // (`CollectionCreateSerializer.validate`: private).
    if (newMode === 'COMMUNITY') setVisibility('PRIVATE');
    else if (!visibilityTouched) setVisibility('PUBLIC');
  };

  // The title's "required" error waits until the field has been left; what is wrong with
  // what was typed (too long) shows at once.
  const [titleLeft, setTitleLeft] = useState(false);
  const headlineOver = localizedCounter(headline, 64).over;
  const descriptionOver = localizedCounter(description, 2000).over;
  const errors = {};
  if (headlineOver) errors.headline = t('createCollection.maxHeadline');
  else if (titleLeft && !headline.trim()) errors.headline = t('createCollection.titleRequired');
  if (descriptionOver) errors.description = t('createCollection.maxDescription');
  // Why Create waits, said above it and joined to it.
  const reason = [
    missingReason(t, i18n.language, headline.trim() ? [] : ['title']),
    headlineOver && `${t('createCollection.titleLabel')}: ${t('createCollection.maxHeadline')}`,
    descriptionOver && t('createCollection.maxDescription'),
  ]
    .filter(Boolean)
    .join(' ');

  const handleSubmit = async () => {
    if (reason) return;
    setSubmitting(true);
    setToast(null);

    // Only what the person chose here. Everything else (the palette, the summary
    // frequency, the rules of a loan or a reservation…) is the model's default, and
    // the settings pages change it afterwards.
    const body = {
      kind,
      headline: headline.trim(),
      mode: choosesMode ? mode : kindModes[0],
      visibility,
      allowed_thing_types: allowedVerbsFor(kind, mode, membersPrice),
      language,
    };
    if (description.trim()) body.description = description.trim();
    try {
      const res = await apiFetch('/api/v1/collections/', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json();
        navigate(collectionPath(data.code, data.kind));
      } else if (res.status === 429) {
        setToast({ type: 'error', message: t('common.tooManyAttempts') });
      } else {
        const detail = await extractApiError(res);
        setToast({ type: 'error', message: detail || t('createCollection.errorCreating') });
      }
    } catch {
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageLayout backTo={backPath} backLabel={backLabel}>
      <h1 className="page-title-xl">{t(`kinds.${kind}.create`)}</h1>
      <div className="form-grid">
        <FieldNotice
          id="create-collection-text-notice"
          label={t('createCollection.titleLabel')}
          example={TEXT_EXAMPLE}
          after={t('localized.textNoticeAfter')}
        >
          {t('localized.textNotice')}
        </FieldNotice>
        <TextInput
          id="create-collection-headline"
          label={t('createCollection.titleLabel')}
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          onBlur={(event) => {
            setTitleLeft(true);
            sayErrorOnLeave(event);
          }}
          required
          aria-invalid={!!errors.headline}
          invalid={!!errors.headline}
          errorText={errors.headline}
          helperText={localizedHelper(headline, 64, t)}
        />
        <TextArea
          id="create-collection-description"
          label={t('createCollection.descriptionLabel')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          invalid={!!errors.description}
          errorText={errors.description}
          helperText={localizedHelper(description, 2000, t)}
        />
        {choosesMode && (
          <CollectionModeField
            idPrefix="create-collection"
            label={t('createCollection.modeLabel')}
            options={MODE_OPTIONS}
            catalogue={KIND_MODE_OPTIONS}
            value={mode}
            onChange={handleModeChange}
          />
        )}
        <CollectionForm
          idPrefix="create-collection"
          kind={kind}
          mode={mode}
          visibility={visibility}
          setVisibility={chooseVisibility}
          membersPrice={membersPrice}
          setMembersPrice={setMembersPrice}
        />
      </div>
      <div className="form-actions">
        {reason && <ButtonWaitReason id="create-collection-wait" text={reason} />}
        <Button
          fullWidth
          disabled={submitting || !!reason}
          aria-describedby={reason ? 'create-collection-wait' : undefined}
          onClick={handleSubmit}
          style={btnStyle}
        >
          {submitting ? t('common.creating') : t(`kinds.${kind}.create`)}
        </Button>
      </div>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
