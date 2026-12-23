import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import ConfirmDialog from './ConfirmDialog';
import en from '../i18n/locales/en.json';

// What cannot be undone is confirmed in a modal dialog, not a box under the button.
const renderIt = (props = {}) =>
  render(
    <ConfirmDialog
      triggerLabel="Give it up"
      title="Give up your booking?"
      body="It can't be undone."
      confirmLabel="Give it up now"
      onConfirm={() => {}}
      {...props}
    />
  );
const trigger = () => screen.getByRole('button', { name: 'Give it up' });
const dialog = () => screen.getByRole('dialog', { name: 'Give up your booking?' });

beforeEach(() => localStorage.clear());

describe('ConfirmDialog', () => {
  test('pressing the trigger opens a dialog named by the title and sends nothing', () => {
    const onConfirm = vi.fn();
    renderIt({ onConfirm });
    fireEvent.click(trigger());

    expect(dialog()).toHaveTextContent("It can't be undone.");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  test('Escape, the way out and the close icon close it and give the focus back to the trigger', () => {
    renderIt();
    const opener = trigger();
    const outs = [
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(within(dialog()).getByRole('button', { name: en.common.cancel })),
      () => fireEvent.click(within(dialog()).getByRole('button', { name: en.common.close })),
    ];
    for (const out of outs) {
      opener.focus();
      fireEvent.click(opener);
      out();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();
    }
  });

  test('confirming sends once, closes it and gives the focus back to the trigger', async () => {
    const onConfirm = vi.fn().mockResolvedValue();
    renderIt({ onConfirm });
    const opener = trigger();
    opener.focus();
    fireEvent.click(opener);

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Give it up now' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(opener).toHaveFocus();
  });

  test('controlled: the parent decides whether it is open', () => {
    const onClose = vi.fn();
    const { rerender } = renderIt({ open: false, onTriggerClick: vi.fn(), onClose });
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <ConfirmDialog
        open
        onTriggerClick={vi.fn()}
        onClose={onClose}
        triggerLabel="Give it up"
        title="Give up your booking?"
        body="It can't be undone."
        confirmLabel="Give it up now"
        onConfirm={() => {}}
      />
    );
    fireEvent.click(within(dialog()).getByRole('button', { name: en.common.cancel }));

    expect(onClose).toHaveBeenCalled();
  });

  test('while confirming, the confirm button is disabled', () => {
    renderIt({ confirming: true, open: true, onTriggerClick: vi.fn(), onClose: vi.fn() });

    expect(within(dialog()).getByRole('button', { name: /Give it up now/ })).toBeDisabled();
  });
});
