import { useId, useState } from 'react';
import { FileInput, Button, Notification } from 'hds-react';
import { useTranslation } from 'react-i18next';
import Papa from 'papaparse';
import { CSV_PARSE_OPTIONS } from '../utils/csv';
import { useFormatMoney } from '../utils/formatMoney';
import { apiFetch, apiErrorMessage } from '../services/api';
import { uploadImage, UploadRateLimitedError, UPLOADS_PER_HOUR } from '../utils/uploadImage';
import { MAX_GALLERY, MAX_ROWS, mapRow, photoNames, validateRows } from '../utils/bulkCsv';
import { hasAmount } from '../constants/things';
import useTheeeme from '../hooks/useTheeeme';
import hdsLang from '../utils/hdsLang';
import FieldNotice from './FieldNotice';
import StatusRegion from './StatusRegion';
import { errorKey, translateError } from '../utils/errorKey';

// Image extensions recognised inside a ZIP — kept in sync with the backend's
// The server's `IMAGE_TYPES` allow-list (core/views/upload.py).
const IMAGE_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/i;
const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
};
// Shown in the format notice. Language-agnostic, so it lives here rather
// than in the i18n bundles (matches BulkInviteCsv's EXAMPLE_CSV).
const EXAMPLE_CSV = `headline,fee,location,condition,tags,photo,deposit
Cazo de acero,1,LC (08038),GOOD,Cocina,cazo.jpg,10`;

function basename(path) {
  return path.split('/').pop();
}
function mimeFromName(name) {
  return MIME_BY_EXT[name.split('.').pop().toLowerCase()] || 'image/jpeg';
}

/**
 * Bulk-add things from a CSV or a ZIP (F-9). Parses the file client-side with
 * PapaParse, shows a preview, then posts the rows to the atomic batch endpoint
 * (`POST /collections/{code}/things/bulk/`) — all rows are created or none.
 *
 * Plain `.csv`: text-only rows. `.zip` (CSV + image files): each row may name its
 * cover photo by filename in a `photo` column and its carousel in a `photos` column
 * (`|`-separated, up to 8); on import the referenced images are uploaded to the bucket
 * (reusing the ticketed upload path), each name once however many rows use it, and
 * their public_ids are sent as `thumbnail` and `gallery`. Server-side validators reject
 * HTML, line breaks and spreadsheet-formula (CSV) injection per field.
 *
 * Props:
 *   collectionCode – target collection
 *   onImported(count) – called after a successful import
 */
export default function BulkAddCsv({ collectionCode, onImported }) {
  const { t, i18n } = useTranslation();
  const money = useFormatMoney();
  const { btnStyle } = useTheeeme();
  const [rows, setRows] = useState([]);
  // basename(lowercased) → JSZip entry, for the rows' `photo` references (ZIP only).
  const [zipImages, setZipImages] = useState(null);
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const formatPanelId = useId();

  // Map row + validation logic live in ../utils/bulkCsv (pure + unit-tested).
  // Here we only translate the validation key into user-facing copy.
  const validate = (parsed) => {
    const key = validateRows(parsed);
    if (key === 'empty') return errorKey('bulkAdd.empty');
    if (key === 'tooMany') return errorKey('bulkAdd.tooMany', { max: MAX_ROWS });
    if (key === 'headlineRequired') return errorKey('bulkAdd.headlineRequired');
    if (key === 'galleryTooLong') return errorKey('bulkAdd.galleryTooLong', { max: MAX_GALLERY });
    return null;
  };

  const handleFiles = (files) => {
    setError(null);
    setRows([]);
    setZipImages(null);
    setFileInputKey((k) => k + 1);
    const file = files && files[0];
    if (!file) return;
    const isZip = /\.zip$/i.test(file.name) || /zip/i.test(file.type || '');
    if (isZip) parseZip(file);
    else parseCsv(file);
  };

  const parseCsv = (file) => {
    Papa.parse(file, {
      ...CSV_PARSE_OPTIONS,
      complete: (result) => {
        const parsed = (result.data || [])
          .map((raw) => mapRow(raw, false))
          .filter((row) => Object.keys(row).length > 0);
        const err = validate(parsed);
        if (err) setError(err);
        else setRows(parsed);
      },
      error: () => setError(errorKey('bulkAdd.parseError')),
    });
  };

  const parseZip = async (file) => {
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(file);
      let csvEntry = null;
      const images = new Map();
      zip.forEach((path, entry) => {
        if (entry.dir) return;
        const name = basename(path);
        if (name.startsWith('.')) return; // skip __MACOSX / dotfiles
        if (/\.csv$/i.test(name) && !csvEntry) csvEntry = entry;
        else if (IMAGE_RE.test(name)) images.set(name.toLowerCase(), entry);
      });
      if (!csvEntry) {
        setError(errorKey('bulkAdd.zipNoCsv'));
        return;
      }
      const text = await csvEntry.async('string');
      Papa.parse(text, {
        ...CSV_PARSE_OPTIONS,
        complete: (result) => {
          const parsed = (result.data || [])
            .map((raw) => mapRow(raw, true))
            .filter((row) => Object.keys(row).length > 0);
          const err = validate(parsed);
          if (err) {
            setError(err);
            return;
          }
          // Every referenced photo must actually be in the ZIP.
          const names = photoNames(parsed);
          const missing = names.filter((name) => !images.has(name.toLowerCase()));
          if (missing.length > 0) {
            setError(errorKey('bulkAdd.zipMissingImages', { files: missing.join(', ') }));
            return;
          }
          // Each one takes a ticket, and an hour allows `UPLOADS_PER_HOUR` of them: past that
          // the import would stop half-way, so it is refused before the preview.
          if (names.length > UPLOADS_PER_HOUR) {
            setError(
              errorKey('bulkAdd.tooManyPhotos', { count: names.length, max: UPLOADS_PER_HOUR })
            );
            return;
          }
          setZipImages(images);
          setRows(parsed);
        },
        error: () => setError(errorKey('bulkAdd.parseError')),
      });
    } catch {
      setError(errorKey('bulkAdd.zipError'));
    }
  };

  // Upload every photo referenced by the rows once, returning filename → public_id.
  const uploadZipImages = async () => {
    const names = photoNames(rows);
    const idByName = new Map();
    setUploadProgress({ done: 0, total: names.length });
    for (const name of names) {
      const entry = zipImages.get(name.toLowerCase());
      const blob = await entry.async('blob');
      const imgFile = new File([blob], name, { type: blob.type || mimeFromName(name) });
      const { publicId } = await uploadImage(imgFile, 'oiueei/things');
      idByName.set(name, publicId);
      setUploadProgress((p) => ({ done: p.done + 1, total: p.total }));
    }
    return idByName;
  };

  const handleImport = async () => {
    setImporting(true);
    setError(null);
    try {
      let payloadRows;
      if (zipImages) {
        let idByName;
        try {
          idByName = await uploadZipImages();
        } catch (err) {
          setError(
            err instanceof UploadRateLimitedError
              ? errorKey('bulkAdd.uploadRateLimited', { max: UPLOADS_PER_HOUR })
              : errorKey('bulkAdd.imageUploadError')
          );
          return;
        }
        // Swap the filenames for the storage keys they uploaded to: `photo` becomes the
        // `thumbnail`, and `photos` the `gallery`, in the order the CSV lists them.
        payloadRows = rows.map(({ photo, photos, ...rest }) => ({
          ...rest,
          ...(photo ? { thumbnail: idByName.get(photo) } : {}),
          ...(photos ? { gallery: photos.map((name) => idByName.get(name)) } : {}),
        }));
      } else {
        payloadRows = rows;
      }

      const res = await apiFetch(`/api/v1/collections/${collectionCode}/things/bulk/`, {
        method: 'POST',
        body: JSON.stringify({ rows: payloadRows }),
      });
      if (res.ok) {
        const data = await res.json();
        onImported(data.created);
        return;
      }
      if (res.status === 429) {
        setError(errorKey('common.tooManyAttempts'));
        return;
      }
      let data = {};
      try {
        data = await res.json();
      } catch {
        data = {};
      }
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const badRows = data.errors.map((e) => e.row + 1).join(', ');
        setError(errorKey('bulkAdd.rowErrors', { rows: badRows }));
      } else {
        setError(apiErrorMessage(data) || errorKey('bulkAdd.error'));
      }
    } catch {
      setError(errorKey('common.connectionError'));
    } finally {
      setImporting(false);
      setUploadProgress(null);
    }
  };

  const importLabel = importing
    ? uploadProgress
      ? t('bulkAdd.uploadingImages', uploadProgress)
      : t('bulkAdd.importing')
    : t('bulkAdd.import', { count: rows.length });

  return (
    <div className="bulk-add">
      <p className="bulk-add-help">{t('bulkAdd.help')}</p>
      <FieldNotice id={formatPanelId} fieldId="bulk-add-csv" label={t('bulkAdd.formatTitle')} rich>
        <p className="bulk-add-format-body">{t('bulkAdd.formatIntro')}</p>
        <p className="bulk-add-format-body">{t('bulkAdd.formatBody')}</p>
        <pre className="bulk-add-example">{EXAMPLE_CSV}</pre>
        <p className="bulk-add-format-body">
          <a href={`${import.meta.env.BASE_URL}cocina-ejemplo.zip`} download>
            {t('bulkAdd.downloadExample')}
          </a>
        </p>
      </FieldNotice>
      {/* HDS's FileInput describes itself with its own helper line and takes no
          `aria-describedby`, so the notice is tied to the group around it. */}
      <div role="group" aria-describedby={formatPanelId}>
        <FileInput
          key={fileInputKey}
          id="bulk-add-csv"
          label={t('bulkAdd.fileLabel')}
          accept=".csv,text/csv,.zip,application/zip,application/x-zip-compressed"
          multiple={false}
          onChange={handleFiles}
          language={hdsLang(i18n.language)}
          buttonLabel={t('upload.addFileGeneric')}
          disabled={importing}
        />
      </div>
      <StatusRegion>
        {error && (
          <Notification type="error" size="small" style={{ marginTop: 'var(--spacing-s)' }}>
            {translateError(t, error)}
          </Notification>
        )}
      </StatusRegion>
      {rows.length > 0 && (
        <>
          <h3 className="bulk-add-preview-title">{t('bulkAdd.preview', { count: rows.length })}</h3>
          {/* Numbered so the row numbers in an import error map to what's shown. */}
          <ol className="bulk-add-preview">
            {rows.map((row, i) => (
              <li key={i}>
                {row.headline}
                {row.type ? ` — ${t(`types.${row.type}`, row.type)}` : ''}
                {hasAmount(row.fee) ? ` · ${money(row.fee)}` : ''}
                {hasAmount(row.deposit) ? ` · 🔒${money(row.deposit)}` : ''}
                {row.tags ? ` · ${row.tags.join(', ')}` : ''}
                {row.photo || row.photos
                  ? ` · 📷 ${[row.photo, row.photos && `+${row.photos.length}`].filter(Boolean).join(' ')}`
                  : ''}
              </li>
            ))}
          </ol>
          <div className="button-row-wide" style={{ marginTop: 'var(--spacing-s)' }}>
            <Button style={btnStyle} disabled={importing} onClick={handleImport}>
              {importLabel}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
