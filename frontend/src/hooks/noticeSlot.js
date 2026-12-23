import { createContext, useContext } from 'react';

/** The element a page keeps for its notices (see `components/NoticeSlot.jsx`). */
export const NoticeSlotContext = createContext({ slot: null, setSlot: () => {} });

export const useNoticeSlot = () => useContext(NoticeSlotContext).slot;
