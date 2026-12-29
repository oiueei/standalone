import { useContext, useState } from 'react';
import { NoticeSlotContext } from '../hooks/noticeSlot';

/**
 * The place a page keeps under its hero for what it has to say about what the reader just
 * did. A `Toast` paints into it, so every page's notice is in the same place, in the flow
 * of the document. It is not a live region: what is heard goes through `Announcer`, and a
 * live region here would say it twice.
 *
 * `PageLayout` wraps its page in `NoticeSlotProvider` and puts `NoticeSlotRegion` first
 * in the page container; a page with a layout of its own (a collection's) does the same.
 * Outside a provider a `Toast` stands where it is.
 */
export function NoticeSlotProvider({ children }) {
  const [slot, setSlot] = useState(null);
  return (
    <NoticeSlotContext.Provider value={{ slot, setSlot }}>{children}</NoticeSlotContext.Provider>
  );
}

export function NoticeSlotRegion() {
  const { setSlot } = useContext(NoticeSlotContext);
  return <div className="status-region notice-slot" ref={setSlot} />;
}
