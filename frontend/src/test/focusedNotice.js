import { waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * A confirmation that stands where the form was: the focus is on it, and what a screen
 * reader says of it (its accessible name) holds the sentence that matters, not only the
 * label. jsdom does not speak; this pins what it would be given to say.
 */
export async function expectFocusedNotice(...phrases) {
  await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'group'));
  for (const phrase of phrases) {
    expect(document.activeElement).toHaveAccessibleName(expect.stringContaining(phrase));
  }
}
