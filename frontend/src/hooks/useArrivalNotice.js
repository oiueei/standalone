import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * What to hand `navigate` when the page arrived at is to say what was just done:
 * `navigate(path, { state: arrivalState('deleteThing.deleted', { thing: headline }) })`.
 * `values` are the names the sentence takes, as stored: the notice shows each in the
 * reader's language.
 */
export const arrivalState = (messageKey, values) => ({ arrival: { messageKey, values } });

/**
 * The green notice for an action done on the page before. Read once from the navigation
 * state and taken out of it, leaving the rest, so a reload or the back button never says
 * it again.
 *
 * `other` is whatever else the page has to say in the same `Toast`: it comes first, and the
 * arrival notice does not come back after it. Returns what `Toast` takes (`toast`,
 * `focusOnArrival`, and `close` for its `onClose`).
 */
export default function useArrivalNotice(other = null) {
  const location = useLocation();
  const navigate = useNavigate();
  // One object for the life of the page: `Toast` says a message once per object.
  const [arrival] = useState(() =>
    location.state?.arrival ? { type: 'success', ...location.state.arrival } : null
  );
  const [closed, setClosed] = useState(false);
  if (other && arrival && !closed) setClosed(true);

  useEffect(() => {
    if (!location.state?.arrival) return;
    const rest = { ...location.state };
    delete rest.arrival;
    const { pathname, search, hash } = location;
    navigate(
      { pathname, search, hash },
      { replace: true, state: Object.keys(rest).length ? rest : null }
    );
    // Once, as the page opens: what it was opened with is already read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = closed ? null : arrival;
  return { toast: other || shown, focusOnArrival: !other && !!shown, close: () => setClosed(true) };
}
