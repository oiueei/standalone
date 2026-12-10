import { vi, describe, test, expect, beforeEach } from 'vitest';
import en from '../i18n/locales/en.json';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
}));

import { apiFetch } from './api';
import { answerCede } from './cede';

const respond = (data, ok, status) => ({ ok, status, json: () => Promise.resolve(data) });

beforeEach(() => vi.clearAllMocks());

describe('answering a request to give up a booking', () => {
  test.each(['cede', 'keep'])('posts %s to the request it answers', async (answer) => {
    apiFetch.mockResolvedValue(respond({ status: 'ok', outcome: 'kept' }, true, 200));

    await answerCede('ASK001', answer);

    expect(apiFetch).toHaveBeenCalledWith(`/api/v1/bookings/ASK001/${answer}/`, {
      method: 'POST',
    });
  });

  test('an answer the server takes gives back its outcome', async () => {
    apiFetch.mockResolvedValue(respond({ status: 'ok', outcome: 'ceded' }, true, 200));

    expect(await answerCede('ASK001', 'cede')).toEqual({
      ok: true,
      outcome: 'ceded',
      error: null,
      code: null,
    });
  });

  test('a coded refusal gives back its code and its words in the reader’s language', async () => {
    apiFetch.mockResolvedValue(
      respond(
        { error: 'This request has already been answered.', code: 'cede_not_pending' },
        false,
        400
      )
    );

    expect(await answerCede('ASK001', 'keep')).toEqual({
      ok: false,
      outcome: null,
      error: en.requestErrors.cede_not_pending,
      code: 'cede_not_pending',
    });
  });

  test('a refusal with no code, or no body, has no words: the caller words it', async () => {
    apiFetch.mockResolvedValue({
      ok: false,
      status: 502,
      json: () => Promise.reject(new SyntaxError('not JSON')),
    });

    expect(await answerCede('ASK001', 'cede')).toEqual({
      ok: false,
      outcome: null,
      error: null,
      code: null,
    });
  });

  test('a dropped connection resolves, saying so and carrying the error', async () => {
    const cause = new TypeError('Failed to fetch');
    apiFetch.mockRejectedValue(cause);

    expect(await answerCede('ASK001', 'cede')).toEqual({ ok: false, network: true, cause });
  });
});
