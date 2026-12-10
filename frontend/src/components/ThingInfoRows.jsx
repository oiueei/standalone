import { useTranslation } from 'react-i18next';
import {
  IconTicket,
  IconEuroSign,
  IconLock,
  IconCalendar,
  IconLocation,
  IconShield,
  IconLayers,
  IconCheckCircle,
  IconCrossCircle,
  IconDocument,
} from 'hds-react';
import { formatDate } from '../utils/rental';
import { hasAmount } from '../constants/things';
import { useFormatMoney } from '../utils/formatMoney';
import DepositPolicy from './DepositPolicy';
import { orderNoticeText } from '../utils/orderNotice';
import { assetRuleTexts } from '../utils/assetRules';

/**
 * The `thing-card-info` rows shared by ThingPage and ThingLinkbox: type, fee,
 * availability (live for date-based types, the static enum hint otherwise),
 * location and condition. Extra rows specific to a view (e.g. answer/transfer
 * counts on ThingLinkbox) are passed as `children` and rendered after the core
 * rows inside the same container; `lead` is a row a view opens with (ThingPage's pickup
 * point), which the card does not carry.
 */
export default function ThingInfoRows({ thing, isDateBased, hideType = false, lead, children }) {
  const { t } = useTranslation();
  const money = useFormatMoney();
  return (
    <div className="thing-card-info">
      {lead}
      {/* Type row — hidden when the collection allows only one thing type (redundant). */}
      {!hideType && (
        <div className="thing-card-info-row">
          <IconTicket aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.typeLabel')}</span>
          <span>{t('types.' + thing.type)}</span>
        </div>
      )}
      {hasAmount(thing.fee) && (
        <div className="thing-card-info-row">
          <IconEuroSign aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.priceLabel')}</span>
          <span>{money(thing.fee)}</span>
        </div>
      )}
      {/* A distinct icon and a qualifying word, on purpose: a RENT thing shows
          both a price and a deposit, and without something to tell them apart
          "10 €" next to "50 €" reads as one 60 € cost instead of a rental fee
          plus a guarantee that comes back. */}
      {hasAmount(thing.deposit) && (
        <div className="thing-card-info-row">
          <IconLock aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.depositLabel')}</span>
          <span>
            {money(thing.deposit)} {t('thingPage.depositRefundableNote')}
          </span>
        </div>
      )}
      <DepositPolicy thing={thing} />
      {/* Live availability (date-based things): computed from the booking calendar */}
      {isDateBased && (
        <div className="thing-card-info-row">
          <IconCalendar aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.availabilityLabel')}</span>
          <span>
            {thing.available_today
              ? t('availability.IMMEDIATE')
              : thing.next_available
                ? t('availability.nextAvailable', {
                    date: formatDate(thing.next_available),
                  })
                : t('availability.noneSoon')}
          </span>
        </div>
      )}
      {/* Static availability hint (non-date types only) */}
      {!isDateBased && thing.availability && (
        <div className="thing-card-info-row">
          <IconCalendar aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.availabilityLabel')}</span>
          <span>{t('availability.' + thing.availability)}</span>
        </div>
      )}
      {/* A thing made to order: how far ahead, and how many at a time. Where a thing
          with a calendar says when it is free. */}
      {thing.type === 'ORDER_THING' && (
        <>
          <div className="thing-card-info-row">
            <IconCalendar aria-hidden="true" />
            <span>{orderNoticeText(t, thing.order_notice_days)}</span>
          </div>
          <div className="thing-card-info-row">
            <IconLayers aria-hidden="true" />
            <span>{t('thingPage.orderMax', { count: thing.order_max_quantity || 1 })}</span>
          </div>
        </>
      )}
      {/* A pool's shared thing: how long a booking may be, how far ahead it has to be
          made (only when it has to) and how far ahead it can be, as an order's rows. */}
      {thing.type === 'ASSET_THING' &&
        assetRuleTexts(t, thing).map((text) => (
          <div key={text} className="thing-card-info-row">
            <IconCalendar aria-hidden="true" />
            <span>{text}</span>
          </div>
        ))}
      {/* How many identical ones a space has, only when there are several. */}
      {thing.units > 1 && (
        <div className="thing-card-info-row">
          <IconLayers aria-hidden="true" />
          <span>{t('thingPage.unitsCount', { count: thing.units })}</span>
        </div>
      )}
      {/* And how many of them are free today, for a loan or a rental with several. */}
      {thing.units > 1 && thing.units_free_today > 0 && (
        <div className="thing-card-info-row">
          <IconCheckCircle aria-hidden="true" />
          <span>
            {t('thingPage.unitsFreeToday', { free: thing.units_free_today, units: thing.units })}
          </span>
        </div>
      )}
      {/* A pause in force (the server sends no days once it has passed): one day or a
          stretch, in the format the page uses for every date. */}
      {thing.paused_from && thing.paused_until && (
        <div className="thing-card-info-row">
          <IconCrossCircle aria-hidden="true" />
          <span>
            {thing.paused_from === thing.paused_until
              ? t('thingPage.pausedDay', { date: formatDate(thing.paused_from) })
              : t('thingPage.pausedRange', {
                  from: formatDate(thing.paused_from),
                  until: formatDate(thing.paused_until),
                })}
          </span>
        </div>
      )}
      {thing.location && (
        <div className="thing-card-info-row">
          <IconLocation aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.locationLabel')}</span>
          <span>{thing.location}</span>
        </div>
      )}
      {thing.condition && (
        <div className="thing-card-info-row">
          <IconShield aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.conditionLabel')}</span>
          <span>{t('condition.' + thing.condition)}</span>
        </div>
      )}
      {/* The thing's Instructions, a PDF its managers upload: for whoever can see the
          thing, so only the page that is served the link shows it (the card is not). */}
      {thing.instructions_doc_url && (
        <div className="thing-card-info-row">
          <IconDocument aria-hidden="true" />
          <span className="thing-card-info-label">{t('thingPage.instructionsLabel')}</span>
          <a
            href={thing.instructions_doc_url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${t('thingPage.instructionsLabel')} ${t('thingPage.instructionsLink')}. ${t('common.opensInNewTab')}`}
          >
            {t('thingPage.instructionsLink')}
          </a>
        </div>
      )}
      {children}
    </div>
  );
}
