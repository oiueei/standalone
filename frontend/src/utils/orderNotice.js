/**
 * How far ahead a thing made to order has to be ordered, as a sentence: "Can be ordered
 * for the same day" with no notice, "Order it 3 days ahead" otherwise. The thing's card
 * and page (`ThingInfoRows`) and the day picker of the order (`OrderFields`) say it alike.
 */
export const orderNoticeText = (t, days) =>
  days > 0 ? t('thingPage.orderNotice', { count: days }) : t('thingPage.orderNoticeSameDay');
