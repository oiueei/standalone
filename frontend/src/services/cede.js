import { apiFetch, codedErrorMessage } from './api';

/**
 * Answer a request to give up a shared booking: `answer` is `'cede'` (give it up) or
 * `'keep'`. One call for every place that offers the two buttons (the inbox, My
 * bookings), so they read the server the same way.
 *
 * Resolves, never rejects:
 *  - `{ ok: true, outcome, error: null, code: null }` — `outcome` is the server's
 *    (`'ceded'` or `'kept'`);
 *  - `{ ok: false, outcome: null, error, code }` — `error` is the coded refusal in the
 *    reader's language (`requestErrors.<code>`) or `null`, `code` the server's code or
 *    `null`; the caller words a `null` error itself;
 *  - `{ ok: false, network: true, cause }` — the request never got an answer.
 */
export async function answerCede(requestCode, answer) {
  let res;
  try {
    res = await apiFetch(`/api/v1/bookings/${requestCode}/${answer}/`, { method: 'POST' });
  } catch (cause) {
    return { ok: false, network: true, cause };
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return { ok: true, outcome: data?.outcome ?? null, error: null, code: null };
  return { ok: false, outcome: null, error: codedErrorMessage(data), code: data?.code ?? null };
}
