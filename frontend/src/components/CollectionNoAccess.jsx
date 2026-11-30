import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import PageLayout from './PageLayout';
import RefusalWayOut from './RefusalWayOut';

/**
 * What a collection's page says to a reader who may not see it: not a fault but a fact
 * about their access, so a notice (not an error) and a way out — sign in without a
 * session, Home with one. Shared by the collection's own page and its web address.
 */
export default function CollectionNoAccess() {
  const { t } = useTranslation();
  return (
    <PageLayout title={t('collectionPage.noAccessTitle')} backTo="/" backLabel={t('common.home')}>
      <Notification label={t('common.notice')} type="info">
        {t('collectionPage.noPermission')}
      </Notification>
      <RefusalWayOut />
    </PageLayout>
  );
}
