import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, test, expect } from 'vitest';
import ButtonWaitReason from './ButtonWaitReason';

// The small notice above a button that waits: visible, and the button's own description.
describe('ButtonWaitReason', () => {
  test('a sentence is shown as a small info notice under the id the button points at', () => {
    render(
      <MemoryRouter>
        <ButtonWaitReason id="why" text="Missing: day and duration." />
        <button aria-describedby="why" disabled>
          Reserve
        </button>
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: 'Reserve' })).toHaveAccessibleDescription(
      'Missing: day and duration.'
    );
    expect(document.getElementById('why')).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
