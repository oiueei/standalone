import { useId, useRef, useState } from 'react';
import { FileInput, Button, Notification } from 'hds-react';
import { useTranslation } from 'react-i18next';
import Papa from 'papaparse';
import { apiFetch, apiErrorMessage } from '../services/api';
import { stripSepLine, CSV_DELIMITERS } from '../utils/csv';
import useTheeeme from '../hooks/useTheeeme';
import hdsLang from '../utils/hdsLang';
import FieldNotice from './FieldNotice';
import StatusRegion from './StatusRegion';
import BulkInviteResult from './BulkInviteResult';
import { errorKey, translateError } from '../utils/errorKey';

const MAX_ROWS = 100;
// An "email" column (required) and an optional "name" column.
const COLUMNS = ['email', 'name'];

// Shown in the format hint popover. Language-agnostic, so it lives here rather
// than in the i18n bundles.
const EXAMPLE_CSV = `email,name
lala@your-domain.test,
lele@your-domain.test,LeLe
lili@your-domain.test,Super LiLi
lolo@your-domain.test,
lulu@your-domain.test,`;

/**
 * Bulk-invite collection guests from a CSV. Parses the file client-side with
 * PapaParse, previews the addresses, then posts them to the best-effort batch
 * endpoint (`POST /collections/{code}/invite/bulk/`). Valid, new addresses are
 * invited and emailed; the rest come back as skipped with a reason, which we
 * surface in the summary.
 *
 * Props:
 *   collectionCode – target collection
 *   onInvited() – called after a successful send (e.g. to refresh the list)
 */
export default function BulkInviteCsv({ collectionCode, onInvited }) {
  const { t, i18n } = useTranslation();
  const { btnStyle } = useTheeeme();
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const formatPanelId = useId();
  const sendLockRef = useRef(false);

  const handleFiles = (files) => {
    setError(null);
    setRows([]);
    setResult(null);
    setFileInputKey((k) => k + 1);
    const file = files && files[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      delimitersToGuess: CSV_DELIMITERS,
      beforeFirstChunk: stripSepLine,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: (parseResult) => {
        const parsed = (parseResult.data || [])
          .map((raw) => {
            const row = {};
            for (const col of COLUMNS) {
              const value = raw[col];
              if (value !== undefined && String(value).trim() !== '') {
                row[col] = String(value).trim();
              }
            }
            return row;
          })
          .filter((row) => Object.keys(row).length > 0);

        if (parsed.length === 0) {
          setError(errorKey('bulkInvite.empty'));
        } else if (parsed.length > MAX_ROWS) {
          setError(errorKey('bulkInvite.tooMany', { max: MAX_ROWS }));
        } else if (parsed.some((row) => !row.email)) {
          setError(errorKey('bulkInvite.emailRequired'));
        } else {
          setRows(parsed);
        }
      },
      error: () => setError(errorKey('bulkInvite.parseError')),
    });
  };

  const handleSend = async () => {
    if (sendLockRef.current) return;
    sendLockRef.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/collections/${collectionCode}/invite/bulk/`, {
        method: 'POST',
        body: JSON.stringify({ invites: rows }),
      });
      if (res.ok) {
        const data = await res.json();
        setResult(data);
        setRows([]);
        if (onInvited) onInvited();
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
      setError(apiErrorMessage(data) || errorKey('bulkInvite.error'));
    } catch {
      setError(errorKey('common.connectionError'));
    } finally {
      setSending(false);
      sendLockRef.current = false;
    }
  };

  return (
    <div className="bulk-add">
      <p className="bulk-add-help">{t('bulkInvite.help')}</p>
      <FieldNotice
        id={formatPanelId}
        fieldId="bulk-invite-csv"
        label={t('bulkInvite.formatTitle')}
        rich
      >
        <p className="bulk-add-format-body">{t('bulkInvite.formatBody')}</p>
        <pre className="bulk-add-example">{EXAMPLE_CSV}</pre>
      </FieldNotice>
      {/* HDS's FileInput describes itself with its own helper line and takes no
          `aria-describedby`, so the notice is tied to the group around it. */}
      <div role="group" aria-describedby={formatPanelId}>
        <FileInput
          key={fileInputKey}
          id="bulk-invite-csv"
          label={t('bulkInvite.fileLabel')}
          accept=".csv,text/csv"
          multiple={false}
          onChange={handleFiles}
          language={hdsLang(i18n.language)}
          buttonLabel={t('upload.addFileGeneric')}
          disabled={sending}
        />
      </div>
      <StatusRegion>
        {error && (
          <Notification type="error" size="small" style={{ marginTop: 'var(--spacing-s)' }}>
            {translateError(t, error)}
          </Notification>
        )}
      </StatusRegion>
      <BulkInviteResult result={result} />
      {rows.length > 0 && (
        <>
          <h3 className="bulk-add-preview-title">
            {t('bulkInvite.preview', { count: rows.length })}
          </h3>
          <ol className="bulk-add-preview">
            {rows.map((row, i) => (
              <li key={i}>
                {row.email}
                {row.name ? ` — ${row.name}` : ''}
              </li>
            ))}
          </ol>
          <div className="button-row-wide" style={{ marginTop: 'var(--spacing-s)' }}>
            <Button style={btnStyle} disabled={sending} onClick={handleSend}>
              {sending ? t('common.sending') : t('bulkInvite.send', { count: rows.length })}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
