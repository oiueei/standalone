import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { TextInput, Button } from 'hds-react';
import PageLayout from '../components/PageLayout';
import ImageUpload from '../components/ImageUpload';
import TheeemeSelector from '../components/TheeemeSelector';
import KoroSelector from '../components/KoroSelector';
import TagInput from '../components/TagInput';
import FieldNotice from '../components/FieldNotice';
import LoadingSpinner from '../components/LoadingSpinner';
import CollectionFormRefusal from '../components/CollectionFormRefusal';
import Toast from '../components/Toast';
import { useFocusFirstInvalid } from '../utils/focusFirstInvalid';
import ButtonWaitReason from '../components/ButtonWaitReason';
import useTheeeme from '../hooks/useTheeeme';
import useTheeemeList from '../hooks/useTheeemeList';
import useCollectionForm from '../hooks/useCollectionForm';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { apiFetch } from '../services/api';
import { useLocalized } from '../utils/localized';
import { normalizeSlug, slugFormatError } from '../utils/collectionSlug';
import useUnchanged from '../hooks/useUnchanged';

// How long the typing has to rest before the name is asked about.
export const SLUG_DEBOUNCE_MS = 400;
// The refusals of a web address the field has words for (`collectionSettings.webAddress.errors.*`).
const SLUG_ERRORS = ['format', 'reserved', 'taken', 'limit', 'too_many'];

const TAGS_EXAMPLE = '{"es": "Juguetes", "ca": "Joguines"}';

/**
 * The collection's look: logo, palette, wave, tags and the page "Home" leads to.
 *
 * It sends only these fields (`thumbnail`, `koro`, `tags`, `home_page`, `theeeme`
 * when one is chosen and `slug` when the web address changed) and only once the collection has loaded: the
 * PATCH is partial, so nothing else of the collection is touched, and the save
 * button stays disabled while it loads so a save can never carry blanks.
 */
export default function CollectionAppearancePage() {
  const { t } = useTranslation();
  const L = useLocalized();
  const { code } = useParams();
  const { btnStyle } = useTheeeme();
  const theeemes = useTheeemeList();
  const [headline, setHeadline] = useState('');
  const [thumbnail, setThumbnail] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [theeeme, setTheeeme] = useState('');
  const [koro, setKoro] = useState('basic');
  const [tags, setTags] = useState([]);
  const [homePage, setHomePage] = useState('');
  const [slug, setSlug] = useState('');
  const [savedSlug, setSavedSlug] = useState('');
  const [slugCheck, setSlugCheck] = useState(null);
  const [slugRefused, setSlugRefused] = useState(null);
  const focusInvalid = useFocusFirstInvalid();
  const { loading, loaded, refusal, base, save, submitting, toast, setToast } = useCollectionForm(
    code,
    {
      onLoad: (data) => {
        setHeadline(data.headline || '');
        setThumbnail(data.thumbnail || '');
        setThumbnailUrl(data.thumbnail_url || '');
        setTheeeme(data.theeeme || '');
        setKoro(data.koro || 'basic');
        setTags(data.tags || []);
        setHomePage(data.home_page || '');
        setSlug(data.slug || '');
        setSavedSlug(data.slug || '');
      },
    }
  );
  useDocumentTitle(
    headline
      ? t('titles.collectionAppearance', { headline: L(headline) })
      : t('titles.collectionAppearanceDefault')
  );

  const typedSlug = normalizeSlug(slug);
  const slugChanged = typedSlug !== savedSlug;
  const slugFormat = slugChanged && typedSlug ? slugFormatError(typedSlug) : null;

  // Ask whether the name is free once the typing has rested. Typing again (or leaving)
  // drops the pending question and the answer of one already sent, so the last name
  // typed is the only one whose answer is ever shown.
  useEffect(() => {
    if (!loaded || !slugChanged || !typedSlug || slugFormat) return undefined;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/api/v1/collections/slug-available/?slug=${encodeURIComponent(typedSlug)}&collection=${code}`
        );
        if (!current || !res.ok) return;
        const data = await res.json();
        // A reason the page has no words for is no verdict: the server still judges the save.
        if (current && (data.reason === null || SLUG_ERRORS.includes(data.reason))) {
          setSlugCheck({ slug: typedSlug, reason: data.reason });
        }
      } catch {
        // No answer is no verdict: the server still judges the save.
      }
    }, SLUG_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [loaded, slugChanged, typedSlug, slugFormat, code]);

  const answered = slugCheck?.slug === typedSlug ? slugCheck : null;
  const refused = slugRefused?.slug === typedSlug ? slugRefused.code : null;
  const slugError = slugFormat || answered?.reason || refused || null;
  // Why Save waits: the web address the field itself refuses.
  const reason = slugError ? t(`collectionSettings.webAddress.errors.${slugError}`) : '';
  const slugAvailable = !slugError && answered !== null && answered.reason === null;

  const handleSlugRefused = (data) => {
    const refusalCode = Array.isArray(data?.slug) ? data.slug[0] : null;
    // Only a refusal the field has words for is painted on it; any other goes to the toast,
    // in the server's own words, never as the path of a missing key.
    if (!SLUG_ERRORS.includes(refusalCode)) return false;
    setSlugRefused({ slug: typedSlug, code: refusalCode });
    focusInvalid();
    return true;
  };

  // What Save sends, built in one place: the submit sends it and «has anything changed?» reads it.
  const buildBody = () => {
    const body = {
      thumbnail: thumbnail || '',
      koro,
      tags,
      home_page: homePage.trim(),
    };
    if (theeeme) body.theeeme = theeeme;
    if (slugChanged) body.slug = typedSlug;
    return body;
  };
  const { unchanged } = useUnchanged(buildBody(), loaded);
  // What is missing or wrong comes before «nothing has changed».
  const wait = reason || (unchanged && t('formWait.unchanged'));

  const handleSubmit = () => {
    if (!loaded || wait) return;
    const body = buildBody();
    save(body, { onRefused: handleSlugRefused });
  };

  if (loading) return <LoadingSpinner />;
  if (refusal) return <CollectionFormRefusal refusal={refusal} base={base} />;

  return (
    <PageLayout backTo={base} backLabel={L(headline) || t('common.collection')}>
      <h1 className="page-title-xl">{t('collectionSettings.appearance')}</h1>
      <div className="form-grid">
        <ImageUpload
          id="appearance-thumbnail"
          label={t('collectionSettings.logoLabel')}
          helperText={t('collectionSettings.logoHelper')}
          onChange={setThumbnail}
          currentUrl={thumbnailUrl}
          folder="oiueei/collections"
        />
        <TheeemeSelector theeemes={theeemes} value={theeeme} onChange={setTheeeme} />
        <KoroSelector value={koro} onChange={setKoro} />
        <div>
          <FieldNotice
            id="appearance-tags-notice"
            label={t('createCollection.tagsLabel')}
            example={TAGS_EXAMPLE}
          >
            {t('localized.tagsNotice')}
          </FieldNotice>
          <TagInput
            tags={tags}
            onChange={setTags}
            label={t('createCollection.tagsLabel')}
            placeholder={t('createCollection.tagsPlaceholder')}
            helperText={t('createCollection.tagsHelper')}
          />
        </div>
        <TextInput
          id="appearance-home-page"
          type="url"
          label={t('homePage.label')}
          helperText={t('homePage.helper')}
          placeholder="https://…"
          value={homePage}
          onChange={(e) => setHomePage(e.target.value)}
          maxLength={128}
        />
        <div>
          <FieldNotice id="appearance-slug-notice" label={t('collectionSettings.webAddress.label')}>
            {t('collectionSettings.webAddress.notice')}
          </FieldNotice>
          <TextInput
            id="appearance-slug"
            label={t('collectionSettings.webAddress.label')}
            helperText={t('collectionSettings.webAddress.helper')}
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            invalid={!!slugError}
            errorText={
              slugError ? t(`collectionSettings.webAddress.errors.${slugError}`) : undefined
            }
            successText={
              slugAvailable
                ? t('collectionSettings.webAddress.available', {
                    url: `${window.location.origin}/c/${typedSlug}`,
                  })
                : undefined
            }
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="form-actions">
        {wait && <ButtonWaitReason id="appearance-wait" text={wait} />}
        <Button
          disabled={submitting || !loaded || !!wait}
          aria-describedby={wait ? 'appearance-wait' : undefined}
          onClick={handleSubmit}
          style={{ ...btnStyle, width: '100%' }}
        >
          {submitting ? t('common.saving') : t('common.save')}
        </Button>
      </div>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
