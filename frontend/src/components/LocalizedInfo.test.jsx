import { render, screen } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import LocalizedInfo from './LocalizedInfo';
import en from '../i18n/locales/en.json';

// What the (i) used to hide behind a press — and open under the field, cut by the edge
// of the window — is a notice on the page: whoever reads the form reads it.
describe('LocalizedInfo', () => {
  test('says the whole of it without pressing anything', () => {
    render(<LocalizedInfo id="info" />);

    expect(screen.getByText(en.localized.hint)).toBeInTheDocument();
    expect(screen.getByText(en.localized.infoBody)).toBeInTheDocument();
    expect(screen.getByText(en.localized.infoFallback)).toBeInTheDocument();
    expect(screen.getByText(/"es": "Las cosas de mamá"/).tagName).toBe('CODE');
  });

  test('has no (i) button to open', () => {
    render(<LocalizedInfo id="info" />);

    expect(screen.queryByRole('button', { name: en.localized.infoTitle })).toBeNull();
    expect(document.querySelector('[aria-expanded]')).toBeNull();
  });

  test('the bio says its own words', () => {
    render(<LocalizedInfo id="info" variant="bio" />);

    expect(screen.getByText(en.localized.bioHint)).toBeInTheDocument();
    expect(screen.getByText(en.localized.bioInfoBody)).toBeInTheDocument();
  });

  test('is a notice named for what it says, with the id the field points at', () => {
    render(<LocalizedInfo id="info" />);

    expect(document.getElementById('info')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: `Notice: ${en.localized.infoTitle}` })
    ).toBeInTheDocument();
  });
});
