import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import InlineConfirm from './InlineConfirm';
import en from '../i18n/locales/en.json';

// The light confirm: a box under its trigger, for what can be taken back.
const renderIt = (props = {}) =>
  render(
    <InlineConfirm
      triggerLabel="Dismiss all"
      title="Dismiss all 3?"
      body="They disappear from here."
      confirmLabel="Dismiss all"
      onConfirm={() => {}}
      {...props}
    />
  );
const trigger = () => screen.getByRole('button', { name: 'Dismiss all', expanded: false });

beforeEach(() => localStorage.clear());

describe('InlineConfirm moves the focus where the box is', () => {
  test('opening it puts the focus on its title and scrolls it into view', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderIt();
    fireEvent.click(trigger());

    expect(screen.getByText('Dismiss all 3?').closest('p')).toHaveFocus();
    expect(scroll).toHaveBeenCalled();
  });

  test('Escape closes it and the focus goes back to the trigger', () => {
    renderIt();
    const opener = trigger();
    opener.focus();
    fireEvent.click(opener);

    fireEvent.keyDown(screen.getByText('Dismiss all 3?'), { key: 'Escape' });

    expect(screen.queryByText('Dismiss all 3?')).toBeNull();
    expect(opener).toHaveFocus();
  });

  test('Cancel is a secondary button, closes it and the focus goes back to the trigger', () => {
    renderIt();
    const opener = trigger();
    opener.focus();
    fireEvent.click(opener);

    const cancel = within(screen.getByText('Dismiss all 3?').closest('div')).getByRole('button', {
      name: en.common.cancel,
    });
    expect(cancel.className).toMatch(/Button-module_secondary/);
    fireEvent.click(cancel);

    expect(screen.queryByText('Dismiss all 3?')).toBeNull();
    expect(opener).toHaveFocus();
  });
});
