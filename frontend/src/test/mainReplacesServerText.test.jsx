// The server fills `#root` with a little text for readers that run no JavaScript
// (core.services.link_preview: a crawler reads it). The app is a client render, not
// a hydration: when it mounts, that text has to go and the app take its place, with
// no hydration warning — the markup was never React's.
import { act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';

vi.mock('../App.jsx', () => ({ default: () => <p>The app</p> }));
vi.mock('../utils/reloadOnStaleChunk.js', () => ({ installStaleChunkReload: () => {} }));

const SERVER_TEXT =
  '<main><h1>OIUEEI</h1><p>share what you have with the people around you</p>' +
  '<p><a href="/login">Sign in</a> · <a href="/legal">Privacy &amp; legal</a></p></main>';

describe('main.jsx over the text the server put in #root', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  test('the app replaces the text and nothing of it is left', async () => {
    document.body.innerHTML = `<div id="root">${SERVER_TEXT}</div>`;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A hydration mismatch is not logged: React reports it to the window.
    const reported = [];
    const onError = (event) => {
      reported.push(event.error ?? event.message);
      event.preventDefault();
    };
    window.addEventListener('error', onError);

    try {
      await act(async () => {
        await import('../main.jsx');
      });
    } finally {
      window.removeEventListener('error', onError);
    }

    const root = document.getElementById('root');
    expect(root.innerHTML).toBe('<p>The app</p>');
    expect(root.querySelector('main')).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
  });
});
