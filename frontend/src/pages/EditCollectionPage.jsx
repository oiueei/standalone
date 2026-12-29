import { useState } from 'react';
import { useParams, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { TextInput, TextArea, Select, Button } from 'hds-react';
import { apiFetch } from '../services/api';
import PageLayout from '../components/PageLayout';
import CollectionForm from '../components/CollectionForm';
import CollectionModeField from '../components/CollectionModeField';
import FieldNotice from '../components/FieldNotice';
import useCapabilities, { isOfferable } from '../hooks/useCapabilities';
import LoadingSpinner from '../components/LoadingSpinner';
import CollectionFormRefusal from '../components/CollectionFormRefusal';
import Toast from '../components/Toast';
import { useFocusFirstInvalid } from '../utils/focusFirstInvalid';
import ButtonWaitReason from '../components/ButtonWaitReason';
import { missingReason } from '../utils/missingFields';
import useTheeeme from '../hooks/useTheeeme';
import useCollectionForm from '../hooks/useCollectionForm';
import {
  useLocalized,
  localizedCounter,
  localizedHelper,
  isBlankLocalized,
} from '../utils/localized';
import hdsLang from '../utils/hdsLang';
import { allowedVerbsFor, membersPriceFromVerbs } from '../utils/collectionKind';
import { KIND_MODES } from '../constants/things';
import useDocumentTitle from '../hooks/useDocumentTitle';
import sayErrorOnLeave from '../utils/sayErrorOnLeave';
import useUnchanged from '../hooks/useUnchanged';

// A code sample the owner copies: the keys are the language codes the server accepts, so it
// reads the same in whatever language the form is in.
const TEXT_EXAMPLE = '{"es": "Las cosas de mamá", "ca": "Les coses de mama"}';

/**
 * `/{kind}/{code}/edit`: what the collection is called and how it is run — title,
 * description, state, mode (with the members' price switch for a community) and
 * visibility — and, at the foot, deleting it (the founder's) and pausing it. Everything
 * else about a collection has a page under the settings menu (Appearance, Notifications,
 * Availability), each sending only its own fields.
 *
 * The PATCH sends exactly `headline`, `description`, `status`, `mode`, `visibility`,
 * `search_listed` and `allowed_thing_types` — plus, in a library, `accepts_donations` and
 * `donations_info` — and only once the collection has loaded. The search engines switch
 * is shown only while the group is public; its value is sent as it stands either way.
 */
export default function EditCollectionPage() {
  const { t, i18n } = useTranslation();
  // The form holds the raw value (the owner edits the map itself); only the
  // page title and the back label show the resolved words.
  const L = useLocalized();
  const { code } = useParams();
  const navigate = useNavigate();
  const userCode = localStorage.getItem('userCode');
  const { tc, btnStyle, btnSecondaryStyle } = useTheeeme();
  const [headline, setHeadline] = useState('');
  useDocumentTitle(
    headline
      ? t('titles.editCollection', { headline: L(headline) })
      : t('titles.editCollectionDefault')
  );
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [mode, setMode] = useState('PROPRIETARY');
  // The mode as the server has it, which is **not** `mode` once the user starts
  // picking. It is what `isOfferable` needs: the server judges only a *change*,
  // so the stored mode is always submittable, while the one currently selected
  // in the form carries no such promise. Keying the filter on `mode` made a
  // withheld-but-stored option vanish the moment anything else was clicked,
  // stranding the owner on a form that could no longer express what they had.
  const [savedMode, setSavedMode] = useState(null);
  const [visibility, setVisibility] = useState('PRIVATE');
  // Whether search engines may list the group (curators read it; off for a new group).
  const [searchListed, setSearchListed] = useState(false);
  // The kind is the collection's own and never changes: the page shows it as a fact
  // about the collection and sends it nowhere.
  const [kind, setKind] = useState('');
  // Whether the members of a COMMUNITY stall or library may set a price (both of the
  // kind's verbs stored) or only give and lend (the free verb alone).
  const [membersPrice, setMembersPrice] = useState(true);
  // A library's donations: the switch and the instructions its "Donate things" page shows.
  // Turning the switch off keeps the text, and the PATCH sends it as it stands.
  const [acceptsDonations, setAcceptsDonations] = useState(false);
  // What is saved, not the switch being edited: with donations off `/donate` is not found.
  const [savedAcceptsDonations, setSavedAcceptsDonations] = useState(false);
  const [donationsInfo, setDonationsInfo] = useState('');
  const [donationsError, setDonationsError] = useState('');
  const focusInvalid = useFocusFirstInvalid();
  const [pauseMessage, setPauseMessage] = useState('');
  const [isPaused, setIsPaused] = useState(false);
  // The one control on this page still stricter than "the server enforces
  // it": deleting the collection is deliberately not a co-owner power, and
  // the button isn't worth showing to someone the server would refuse.
  // Everything else here (save, pause) already carries no client-side gate at
  // all — a co-owner reaching this page saves exactly as the founder would, no
  // change needed.
  const [ownerCode, setOwnerCode] = useState(null);
  const isOwner = userCode === ownerCode;
  const [pauseSubmitting, setPauseSubmitting] = useState(false);
  const [titleLeft, setTitleLeft] = useState(false);
  // Reading, the saved palette and language, and the PATCH with its refusals are the
  // hook's; the page follows the *saved* language, so rewriting the title does not
  // move its own.
  const { loading, loaded, refusal, base, save, submitting, toast, setToast } = useCollectionForm(
    code,
    {
      onLoad: (data) => {
        setOwnerCode(data.owner || null);
        setHeadline(data.headline || '');
        setDescription(data.description || '');
        setStatus(data.status || 'ACTIVE');
        setMode(data.mode || 'PROPRIETARY');
        setSavedMode(data.mode || 'PROPRIETARY');
        setVisibility(data.visibility || 'PRIVATE');
        setSearchListed(!!data.search_listed);
        setKind(data.kind || '');
        setMembersPrice(membersPriceFromVerbs(data.kind, data.allowed_thing_types));
        setAcceptsDonations(!!data.accepts_donations);
        setSavedAcceptsDonations(!!data.accepts_donations);
        setDonationsInfo(data.donations_info || '');
        setPauseMessage(data.pause_message || '');
        setIsPaused(data.is_paused || false);
      },
    }
  );

  const STATUS_OPTIONS = [
    { label: t('editCollection.statusActive'), value: 'ACTIVE' },
    { label: t('editCollection.statusInactive'), value: 'INACTIVE' },
  ];

  const ALL_MODE_OPTIONS = [
    {
      label: t('createCollection.modeProprietaryFull'),
      value: 'PROPRIETARY',
    },
    {
      label: t('createCollection.modeCommunityFull'),
      value: 'COMMUNITY',
    },
  ];
  // A network is fixed at creation: it is shown, not chosen, and no other collection
  // can become one (the server refuses both). Its mode is a sentence, not a radio.
  const isNetwork = savedMode === 'NETWORK';
  // `savedMode` — not `mode` — is the current value here: a collection opened
  // before this deployment narrowed still shows the mode it is in, and keeps
  // showing it while the owner tries the alternatives. The server only judges a
  // change; a form that hid the stored answer would submit a wrong one.
  const capabilities = useCapabilities();
  // The modes the kind may be changed between (`KIND_MODES`, without the network, which
  // is fixed at creation): a shed is always PROPRIETARY, so it has no mode to change.
  const kindModes = (KIND_MODES[kind] || []).filter((m) => m !== 'NETWORK');
  const choosesMode = kindModes.length > 1;
  const MODE_OPTIONS = ALL_MODE_OPTIONS.filter(
    (opt) =>
      kindModes.includes(opt.value) &&
      isOfferable(capabilities, 'collection_modes', opt.value, savedMode)
  );

  const handleModeChange = (newMode) => {
    if (newMode === mode) return;
    setMode(newMode);
  };

  const isLibrary = kind === 'LIBRARY';
  const donationsOver = isLibrary && localizedCounter(donationsInfo, 2000).over;
  // The server refuses "on" with no words in any language (a button to a blank page).
  const donationsMissing = isLibrary && acceptsDonations && isBlankLocalized(donationsInfo);

  // The title's "required" error waits until the field has been left; what is wrong with
  // what was typed (too long) shows at once.
  const headlineOver = localizedCounter(headline, 64).over;
  const descriptionOver = localizedCounter(description, 2000).over;
  const errors = {};
  if (headlineOver) errors.headline = t('editCollection.maxHeadline');
  else if (titleLeft && !headline.trim()) errors.headline = t('editCollection.titleRequired');
  if (descriptionOver) errors.description = t('editCollection.maxDescription');
  // Why Save waits, said above it and joined to it.
  const reason = [
    missingReason(t, i18n.language, headline.trim() ? [] : ['title']),
    headlineOver && `${t('editCollection.titleLabel')}: ${t('editCollection.maxHeadline')}`,
    descriptionOver && t('editCollection.maxDescription'),
    donationsOver && t('donations.maxLength'),
    donationsMissing && t('donations.infoRequired'),
  ]
    .filter(Boolean)
    .join(' ');

  // What Save sends, built in one place: the submit sends it and «has anything changed?» reads it.
  const buildBody = () => {
    const body = {
      headline: headline.trim(),
      description: description.trim(),
      status,
      mode,
      visibility,
      search_listed: searchListed,
      allowed_thing_types: allowedVerbsFor(kind, mode, membersPrice),
    };

    if (isLibrary) {
      body.accepts_donations = acceptsDonations;
      body.donations_info = donationsInfo.trim();
    }
    return body;
  };
  const { unchanged } = useUnchanged(buildBody(), loaded);
  // What is missing or wrong comes before «nothing has changed».
  const wait = reason || (unchanged && t('formWait.unchanged'));

  const handleSubmit = () => {
    if (!loaded || wait) return;
    const body = buildBody();
    setDonationsError('');
    save(body, {
      onRefused: (data) => {
        if (data?.code !== 'donations_info_required') return false;
        setDonationsError(t('donations.infoRequired'));
        focusInvalid();
        return true;
      },
    });
  };

  if (loading) {
    return <LoadingSpinner />;
  }
  if (refusal) return <CollectionFormRefusal refusal={refusal} base={base} />;

  const handlePauseToggle = async () => {
    setPauseSubmitting(true);
    setToast(null);
    const newMessage = isPaused ? '' : pauseMessage.trim();
    try {
      const res = await apiFetch(`/api/v1/collections/${code}/`, {
        method: 'PATCH',
        body: JSON.stringify({ pause_message: newMessage }),
      });
      if (res.ok) {
        setIsPaused(!isPaused);
        if (isPaused) setPauseMessage('');
        setToast({ type: 'success', message: isPaused ? t('pause.resumed') : t('pause.paused') });
      } else {
        setToast({ type: 'error', message: t('common.error') });
      }
    } catch {
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setPauseSubmitting(false);
    }
  };

  return (
    <PageLayout backTo={`${base}`} backLabel={L(headline) || t('common.collection')}>
      <h1 className="page-title-xl">{t('editCollection.pageTitle')}</h1>
      {kind && <p className="collection-kind">{t(`kinds.${kind}.long`)}</p>}
      <div className="form-grid">
        <FieldNotice
          id="edit-collection-text-notice"
          label={t('editCollection.titleLabel')}
          example={TEXT_EXAMPLE}
          after={t('localized.textNoticeAfter')}
        >
          {t('localized.textNotice')}
        </FieldNotice>
        <TextInput
          id="edit-collection-headline"
          label={t('editCollection.titleLabel')}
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
          id="edit-collection-description"
          label={t('editCollection.descriptionLabel')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          invalid={!!errors.description}
          errorText={errors.description}
          helperText={localizedHelper(description, 2000, t)}
        />
        <Select
          id="edit-collection-status"
          texts={{
            label: t('editCollection.statusLabel'),
            assistive: t('editCollection.statusHelper'),
            language: hdsLang(i18n.language),
          }}
          options={STATUS_OPTIONS}
          value={status}
          onChange={(selectedOptions) => {
            if (selectedOptions.length > 0) {
              setStatus(selectedOptions[0].value);
            }
          }}
        />
        {isNetwork && (
          <p className="form-hero-text" id="edit-collection-network-note">
            {t('editCollection.networkFixed')}
          </p>
        )}
        {choosesMode && !isNetwork && (
          <CollectionModeField
            idPrefix="edit-collection"
            label={t('editCollection.modeLabel')}
            options={MODE_OPTIONS}
            catalogue={ALL_MODE_OPTIONS}
            value={mode}
            onChange={handleModeChange}
          />
        )}
        <CollectionForm
          idPrefix="edit-collection"
          kind={kind}
          mode={mode}
          visibility={visibility}
          setVisibility={setVisibility}
          searchListed={{ listed: searchListed, setListed: setSearchListed }}
          membersPrice={membersPrice}
          setMembersPrice={setMembersPrice}
          donations={
            isLibrary
              ? {
                  accepts: acceptsDonations,
                  setAccepts: setAcceptsDonations,
                  info: donationsInfo,
                  setInfo: (v) => {
                    setDonationsInfo(v);
                    setDonationsError('');
                  },
                  error: donationsMissing ? t('donations.infoRequired') : donationsError,
                  previewPath: savedAcceptsDonations ? `${base}/donate` : null,
                }
              : null
          }
        />
      </div>
      <div className="form-actions">
        {wait && <ButtonWaitReason id="edit-collection-wait" text={wait} />}
        <Button
          disabled={submitting || !loaded || !!wait}
          aria-describedby={wait ? 'edit-collection-wait' : undefined}
          onClick={handleSubmit}
          style={{ ...btnStyle, width: '100%' }}
        >
          {submitting ? t('common.saving') : t('common.save')}
        </Button>
        {isOwner && (
          <Button
            variant="secondary"
            fullWidth
            disabled={submitting}
            onClick={() => {
              navigate(`${base}/delete`, {
                state: {
                  backPath: `${base}/edit`,
                  backLabel: L(headline) || t('common.collection'),
                },
              });
            }}
            style={{ ...btnSecondaryStyle, marginTop: 'var(--spacing-s)' }}
          >
            {t('common.delete')}
          </Button>
        )}
      </div>
      <div
        style={{
          marginTop: 'var(--spacing-xl)',
          borderTop: '1px solid var(--color-black-20)',
          paddingTop: 'var(--spacing-m)',
        }}
      >
        <h2>{t('pause.sectionHeading')}</h2>
        <p>{t('pause.sectionHelper')}</p>
        {!isPaused && (
          <div className="form-grid">
            <TextArea
              id="pause-message"
              label={t('pause.messageLabel')}
              helperText={`${pauseMessage.length}/256 — ${t('pause.messageHelper')}`}
              value={pauseMessage}
              onChange={(e) => setPauseMessage(e.target.value)}
              maxLength={256}
            />
          </div>
        )}
        {isPaused && (
          <blockquote
            style={{
              borderLeft: `4px solid ${tc.color_01 ? `var(--color-${tc.color_01})` : 'var(--color-black-50)'}`,
              paddingLeft: 'var(--spacing-m)',
              margin: 'var(--spacing-m) 0',
              fontStyle: 'italic',
            }}
          >
            {pauseMessage}
          </blockquote>
        )}
        {!isPaused && !pauseMessage.trim() && (
          <p
            style={{
              marginTop: 'var(--spacing-s)',
              fontSize: 'var(--fontsize-body-s)',
              color: 'var(--color-black-60)',
            }}
          >
            {t('pause.messageRequiredHint')}
          </p>
        )}
        <div style={{ marginTop: 'var(--spacing-m)' }}>
          <Button
            variant="secondary"
            fullWidth
            disabled={pauseSubmitting || (!isPaused && !pauseMessage.trim())}
            onClick={handlePauseToggle}
            style={btnSecondaryStyle}
          >
            {pauseSubmitting
              ? isPaused
                ? t('pause.resuming')
                : t('pause.pausing')
              : isPaused
                ? t('pause.resumeButton')
                : t('pause.pauseButton')}
          </Button>
        </div>
      </div>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
