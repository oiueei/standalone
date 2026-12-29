import { useState } from 'react';

// The order of an object's keys is not part of what is sent (opening hours typed again).
const stable = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]])
        )
      : v
  );

/**
 * Whether an edit form would send what it would have sent as it loaded, so its Save can
 * wait («Nothing has changed yet.»). `body` is **what the page would send now**, built by the
 * same function the submit uses, so a field that joins the body counts on its own. The
 * starting point is taken on the first render with `ready` (the data is in the fields) and
 * does not move with the language or anything else.
 *
 * `keep()` makes what was sent the new starting point, for a page that stays after saving.
 * With `ready` false (a load that failed) nothing is held back.
 */
export default function useUnchanged(body, ready) {
  const [start, setStart] = useState(null);
  const now = ready ? stable(body) : null;
  if (ready && start === null) setStart(now);
  return {
    unchanged: ready && (start === null || start === now),
    keep: () => setStart(now),
  };
}
