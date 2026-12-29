import { useEffect, useRef, useState } from 'react';
import { ANNOUNCE_DELAY_MS, onAnnounce } from '../utils/announce';

/**
 * The app's one live region for what has to be heard and not seen. It is in the document from
 * the start and outside the routes, because a region mounted together with its message is not
 * announced, and each page would mount its own with it.
 *
 * A message empties the region and is written `ANNOUNCE_DELAY_MS` later, so the same words
 * twice are two changes; those asked for during the wait are written together, in order.
 */
export default function Announcer() {
  const [lines, setLines] = useState([]);
  const queue = useRef([]);
  const timer = useRef(null);

  useEffect(() => {
    const write = () => {
      timer.current = null;
      setLines(queue.current.splice(0).map((m) => (typeof m === 'function' ? m() : m)));
    };
    const schedule = () => {
      if (timer.current === null) timer.current = setTimeout(write, ANNOUNCE_DELAY_MS);
    };
    const stop = onAnnounce((message) => {
      queue.current.push(message);
      setLines([]);
      schedule();
    });
    // StrictMode runs this twice on mount: what was already asked for is still waiting.
    if (queue.current.length) schedule();
    return () => {
      stop();
      clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  return (
    <div role="status" className="sr-only" data-testid="announcer">
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  );
}
