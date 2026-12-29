import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import FocusNotice from './FocusNotice';

describe('FocusNotice', () => {
  test('takes the focus as it appears and is named by its label and its message', () => {
    render(
      <StrictMode>
        <FocusNotice label="Sent" type="success">
          Check your inbox.
        </FocusNotice>
      </StrictMode>
    );
    const group = screen.getByRole('group', { name: 'Sent Check your inbox.' });
    expect(group).toHaveFocus();
    expect(group).toHaveAttribute('tabindex', '-1');
  });

  test('keeps the label a heading', () => {
    render(
      <FocusNotice label="Sent" type="success">
        Check your inbox.
      </FocusNotice>
    );
    expect(screen.getByRole('heading', { name: 'Sent' })).toBeInTheDocument();
  });

  test('nothing in src asks a Notification to focus its own label, which is all it reads', () => {
    const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const offenders = readdirSync(src, { recursive: true })
      .filter((f) => /\.jsx?$/.test(f) && !/\.test\.jsx?$/.test(f))
      .filter((f) =>
        /^\s*autofocus\s*$|<Notification[^>]*\sautofocus\b/m.test(
          readFileSync(path.join(src, f), 'utf8')
        )
      );
    expect(offenders).toEqual([]);
  });
});
