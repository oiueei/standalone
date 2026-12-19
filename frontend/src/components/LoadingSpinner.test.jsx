import fs from 'node:fs';
import { render } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import LoadingSpinner from './LoadingSpinner.jsx';

const CSS = fs.readFileSync('src/App.css', 'utf8');

function ruleOf(selectorPattern) {
  const match = CSS.match(new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

describe('LoadingSpinner', () => {
  test('stays announced to a screen reader from the first moment, whatever it shows', () => {
    const { container } = render(<LoadingSpinner />);
    const status = container.querySelector('.spinner-container');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  test('its container waits 400ms before it fades in, so a quick load shows no spinner', () => {
    // jsdom paints nothing: what can be pinned is the rule the class carries. The
    // wait itself is seen in the browser with a throttled network.
    const rule = ruleOf('\\.spinner-container');
    expect(rule).toMatch(/opacity:\s*0\s*;/);
    expect(rule).toMatch(/animation:\s*spinner-appear [^;]*\s400ms\s+forwards/);
    expect(CSS).toMatch(/@keyframes spinner-appear\s*\{\s*to\s*\{\s*opacity:\s*1/);
  });

  test('with reduced motion it loses the fade but keeps the wait', () => {
    const reduced = CSS.match(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.spinner-container\s*\{([^}]*)\}/
    );
    expect(reduced).not.toBeNull();
    expect(reduced[1]).toMatch(/animation-duration:\s*0s/);
    // The delay is in the base rule's `animation` shorthand and is not overridden.
    expect(reduced[1]).not.toMatch(/animation-delay|animation:/);
  });
});
