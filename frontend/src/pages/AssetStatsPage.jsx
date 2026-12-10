import { useEffect, useState } from 'react';
import { useParams, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import { apiFetch } from '../services/api';
import PageLayout from '../components/PageLayout';
import LoadingSpinner from '../components/LoadingSpinner';
import ResponsiveTable from '../components/ResponsiveTable';
import useTheeeme from '../hooks/useTheeeme';
import useCollectionTheeeme from '../hooks/useCollectionTheeeme';
import useCollectionLanguage from '../hooks/useCollectionLanguage';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { useLocalized } from '../utils/localized';
import { collectionPath, kindOfPrefix } from '../utils/collectionPath';

/**
 * `/pool/:code/stats`: how a pool's shared things were used last month and are booked
 * for the next, for its members and its team (`GET /collections/{code}/asset-stats/`).
 * Per thing, each member's use in the thing's unit and how full it was; then each
 * member's total in hours. Tables, no charts. A reader the server refuses (not a
 * member, not a pool) is told so, in the app's palette. The page wears the pool's palette
 * and speaks its language, like the group's other pages, and its back arrow names the
 * pool; until the answer lands there is only the spinner, so the app's palette never
 * shows for an instant.
 */
export default function AssetStatsPage() {
  const { code } = useParams();
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  const L = useLocalized();
  const { tableTheme } = useTheeeme();
  const kind = kindOfPrefix(pathname.split('/')[1]);
  const back = collectionPath(code, kind);
  useDocumentTitle(t('assetStats.title'));
  const [stats, setStats] = useState(null);
  const [failed, setFailed] = useState(false);
  useCollectionLanguage(stats?.collection_language, [stats?.collection_headline]);
  useCollectionTheeeme(stats?.collection_theeeme_colors, stats?.collection_koro);
  const months = stats?.months;

  useEffect(() => {
    let live = true;
    apiFetch(`/api/v1/collections/${code}/asset-stats/`)
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((data) => live && setStats({ ...data, months: data.months || [] }))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [code]);

  const monthName = (value) => {
    const [year, month] = value.split('-').map(Number);
    return new Intl.DateTimeFormat(i18n.language, { month: 'long', year: 'numeric' }).format(
      new Date(year, month - 1, 1)
    );
  };
  const usageCols = (unit) => [
    {
      key: 'name',
      headerName: t('assetStats.colPerson'),
      transform: (row) => row.name || t('common.aMember'),
    },
    {
      key: 'amount',
      headerName: t('assetStats.colUse'),
      transform: (row) =>
        t(unit === 'DAY' ? 'assetStats.days' : 'assetStats.hours', { count: row.amount }),
    },
  ];
  const table = (rows, unit, caption) =>
    rows.length === 0 ? (
      <p className="text-muted">{t('assetStats.nobody')}</p>
    ) : (
      <ResponsiveTable
        cols={usageCols(unit)}
        rows={rows}
        indexKey="code"
        renderIndexCol={false}
        caption={<span className="sr-only">{caption}</span>}
        dense
        theme={tableTheme}
      />
    );

  if (!failed && !stats) return <LoadingSpinner />;

  return (
    <PageLayout
      title={t('assetStats.title')}
      backTo={back}
      backLabel={L(stats?.collection_headline) || t('common.collection')}
    >
      {failed ? (
        <Notification type="error" label={t('assetStats.refused')} />
      ) : (
        months.map((month) => (
          <section key={month.month} aria-labelledby={`stats-${month.month}`}>
            <h2 id={`stats-${month.month}`}>{monthName(month.month)}</h2>
            {month.things.map((thing) => (
              <div key={thing.code} className="section-mt">
                <h3>{L(thing.headline)}</h3>
                <p>{t('assetStats.occupancy', { percent: thing.occupancy })}</p>
                {table(thing.usage, thing.unit, L(thing.headline))}
              </div>
            ))}
            <div className="section-mt">
              <h3>{t('assetStats.total')}</h3>
              {table(month.total.usage, 'HOUR', t('assetStats.total'))}
            </div>
            <div className="spacer-l" />
          </section>
        ))
      )}
    </PageLayout>
  );
}
