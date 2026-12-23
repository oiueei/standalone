import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, beforeEach } from 'vitest';
import CancelReservationDialog from '../components/CancelReservationDialog';
import ThemedDialog from '../components/ThemedDialog';
import declarePalette from './declarePalette';

// The line along the top of an HDS Dialog is HDS's blue unless the dialog is
// handed `--accent-line-color`. It takes the viewer's primary theeeme colour.

const THEEEME = { color_01: 'tram', color_02: 'engel-medium-light', color_03: 'summer' };

// HDS turns a `theme` into a generated class (`custom-theme-N`) on the dialog's
// container and inserts its rule into a stylesheet (the CSSOM, not an inline style).
const accentLine = () => {
  const dialog = screen.getByRole('dialog');
  const holder = dialog.closest('[class*="dialogContainer"]') || dialog;
  const generated = [...holder.classList].filter((name) => name.startsWith('custom-theme'));
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (generated.some((name) => rule.selectorText?.includes(`.${name}`))) {
        const value = rule.style.getPropertyValue('--accent-line-color');
        if (value) return value.trim();
      }
    }
  }
  return undefined;
};

beforeEach(() => {
  localStorage.clear();
  declarePalette(THEEEME);
});

describe('dialogs carry the theeeme colour', () => {
  test('a dialog takes color_01 of the stored theeeme', () => {
    render(
      <ThemedDialog id="d" aria-labelledby="t" isOpen close={() => {}} closeButtonLabelText="Close">
        <ThemedDialog.Header id="t" title="Sure?" />
        <ThemedDialog.Content>Body</ThemedDialog.Content>
      </ThemedDialog>
    );
    expect(accentLine()).toBe('var(--color-tram)');
  });

  test('the reservation-cancel dialog does too', () => {
    render(
      <CancelReservationDialog
        row={{ _code: 'R1', _thingHeadline: 'Lathe', _when: '01/01/2027' }}
        body="Cancel it?"
        confirmLabel="Cancel reservation"
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );
    expect(accentLine()).toBe('var(--color-tram)');
  });

  test('every Dialog in the app goes through ThemedDialog', () => {
    // ShareCollectionMenu (two), OwnerBookingsPage and ManageInvitesPage open only
    // after a flow; what they share is that none imports HDS's Dialog itself.
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.jsx?$/.test(name) && !/\.test\./.test(name)) files.push(path);
      }
    };
    walk('src');
    const direct = files.filter((f) => {
      if (f.endsWith('ThemedDialog.jsx')) return false;
      const src = readFileSync(f, 'utf8');
      return [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'hds-react'/g)].some((m) =>
        /\bDialog\b/.test(m[1])
      );
    });
    expect(direct).toEqual([]);
  });
});

// A dialog is mounted only while it is open (`{open && <ThemedDialog isOpen …>}`), so
// the focus has to go back to the button that opened it however it is closed.
describe('a dialog gives the focus back to what opened it', () => {
  function Host({ keepTrigger = true, ownTarget = false }) {
    const [open, setOpen] = useState(false);
    const [gone, setGone] = useState(false);
    return (
      <>
        {!gone && <button onClick={() => setOpen(true)}>Open</button>}
        <button id="elsewhere">Elsewhere</button>
        {open && (
          <ThemedDialog
            id="d"
            aria-labelledby="t"
            isOpen
            close={() => setOpen(false)}
            closeButtonLabelText="Close"
            focusAfterCloseElement={ownTarget ? document.getElementById('elsewhere') : undefined}
          >
            <ThemedDialog.Header id="t" title="Sure?" />
            <ThemedDialog.Content>Body</ThemedDialog.Content>
            <ThemedDialog.ActionButtons>
              <button
                onClick={() => {
                  if (!keepTrigger) setGone(true);
                  setOpen(false);
                }}
              >
                Confirm
              </button>
              <button onClick={() => setOpen(false)}>Back</button>
            </ThemedDialog.ActionButtons>
          </ThemedDialog>
        )}
      </>
    );
  }

  const openIt = async () => {
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole('dialog');
  };

  test('Escape returns it to the trigger', async () => {
    render(<Host />);
    await openIt();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  test('the close button returns it to the trigger', async () => {
    render(<Host />);
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  test('the dialog’s own exit button returns it to the trigger', async () => {
    render(<Host />);
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  test('confirming returns it to the trigger', async () => {
    render(<Host />);
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  test('a target the caller passes wins over the trigger', async () => {
    render(<Host ownTarget />);
    await openIt();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('elsewhere')).toHaveFocus();
  });

  test('a trigger that left the page is not focused (no error, focus is not forced)', async () => {
    render(<Host keepTrigger={false} />);
    await openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    expect(document.body).toHaveFocus();
  });
});
