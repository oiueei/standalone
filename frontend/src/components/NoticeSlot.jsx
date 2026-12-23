import { useContext, useState } from 'react';
import { NoticeSlotContext } from '../hooks/noticeSlot';
import StatusRegion from './StatusRegion';

/**
 * The live region a page keeps under its hero for what it has to say about what the
 * reader just did. A `Toast` paints into it, so every page's notice is in the same
 * place, in the flow of the document, in a region that was already there when the
 * message arrived.
 *
 * `PageLayout` wraps its page in `NoticeSlotProvider` and puts `NoticeSlotRegion` first
 * in the page container; a page with a layout of its own (a collection's) does the same.
 * Outside a provider a `Toast` keeps a region of its own where it stands.
 */
export function NoticeSlotProvider({ children }) {
  const [slot, setSlot] = useState(null);
  return (
    <NoticeSlotContext.Provider value={{ slot, setSlot }}>{children}</NoticeSlotContext.Provider>
  );
}

export function NoticeSlotRegion() {
  const { setSlot } = useContext(NoticeSlotContext);
  return <StatusRegion regionRef={setSlot} />;
}
