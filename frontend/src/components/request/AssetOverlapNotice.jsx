import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import { bookingSpan, formatStretch } from '../../utils/assetStretch';

/**
 * What a stretch asked for on a shared thing meets, said before it is sent: the
 * reader's own booking, a request already waiting, one other member's booking (whose
 * holder the request will ask to give it up: `info`) or several (`alert`). Nothing
 * when it meets none of them. `meets`, `blocked` and `holder` are `useAssetRequest`'s.
 */
export default function AssetOverlapNotice({ meets, blocked, holder }) {
  const { t } = useTranslation();
  if (!meets || !(blocked || meets.held.length > 0)) return null;
  return (
    <Notification
      type={holder ? 'info' : 'alert'}
      size="small"
      label={t('request.assetOverlapLabel')}
    >
      {meets.own
        ? t('requestErrors.asset_own_overlap')
        : meets.asked
          ? t('requestErrors.asset_cede_pending')
          : holder
            ? t('request.assetOverlapsOne', {
                name: holder.requester_name || t('common.aMember'),
                when: formatStretch(bookingSpan(holder), !!holder.start_time),
              })
            : t('requestErrors.asset_overlaps_many')}
    </Notification>
  );
}
