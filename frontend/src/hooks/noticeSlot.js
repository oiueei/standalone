import { createContext, useContext } from 'react';

/**
 * The element a page keeps for its notices (see `components/NoticeSlot.jsx`): `null` while
 * it is on its way into the document, `undefined` where no layout keeps one.
 */
export const NoticeSlotContext = createContext({ slot: undefined, setSlot: () => {} });

export const useNoticeSlot = () => useContext(NoticeSlotContext).slot;
