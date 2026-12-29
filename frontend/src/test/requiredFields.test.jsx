import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { openingTags, sourceFiles } from './jsxTags';
import { hears, announced } from './announced';
import { settle } from './settle';
import { dropHdsStyles } from './dropHdsStyles';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  extractApiError: vi.fn(() => Promise.resolve('')),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import Announcer from '../components/Announcer';
import LendingContactFields from '../components/request/LendingContactFields';
import AddThingPage from '../pages/AddThingPage';
import CreateCollectionPage from '../pages/CreateCollectionPage';
import EditCollectionPage from '../pages/EditCollectionPage';
import EditThingPage from '../pages/EditThingPage';
import LoginPage from '../pages/LoginPage';

/**
 * A required field says whether it is wrong in both states: left unsaid, Safari reads an empty
 * one as «invalid data» before anything has been typed. And the one error that shows on leaving
 * a field, an empty title, is heard.
 */

describe('every required text field states aria-invalid', () => {
  test('no <TextInput required> or <TextArea required> in src goes without it', () => {
    let examined = 0;
    const offenders = [];
    for (const file of [
      ...sourceFiles(path.join('src', 'pages')),
      ...sourceFiles(path.join('src', 'components')),
    ]) {
      for (const name of ['TextInput', 'TextArea']) {
        for (const tag of openingTags(fs.readFileSync(file, 'utf8'), name)) {
          if (!/(^|\s)required(?=\s|$|=)/.test(tag.top)) continue;
          examined += 1;
          if (!/(^|\s)aria-invalid=/.test(tag.top)) offenders.push(`${file}:${tag.line}`);
        }
      }
    }
    expect(examined).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });

  test('an empty email on the login door is not invalid', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('aria-invalid', 'false');
  });

  test('a borrower’s details are invalid only once they are marked', () => {
    const values = { full_name: '', address: '', phone: '', identity_document: '' };
    const { rerender } = render(
      <LendingContactFields values={values} errors={{}} onChange={() => {}} />
    );
    for (const box of screen.getAllByRole('textbox')) {
      expect(box).toHaveAttribute('aria-invalid', 'false');
    }
    rerender(
      <LendingContactFields values={values} errors={{ address: 'Needed.' }} onChange={() => {}} />
    );
    expect(screen.getByLabelText(/Address/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Full name/)).toHaveAttribute('aria-invalid', 'false');
  });
});

const ok = (data) => ({ ok: true, status: 200, json: () => Promise.resolve(data) });

const THING = {
  code: 'THG001',
  type: 'GIFT_THING',
  headline: 'Drill',
  description: '',
  status: 'ACTIVE',
  owner: 'USR001',
  can_manage: true,
};
const COLLECTION = {
  code: 'COL001',
  kind: 'STALL',
  headline: 'Toys',
  description: '',
  mode: 'PROPRIETARY',
  visibility: 'PRIVATE',
  status: 'ACTIVE',
  owner: 'USR001',
  is_curator: true,
  allowed_thing_types: ['GIFT_THING'],
  things: [],
  tags: [],
  invites: [],
  co_owners: [],
};

describe('an empty title, left', () => {
  beforeEach(() => {
    dropHdsStyles();
    localStorage.clear();
    localStorage.setItem('userCode', 'USR001');
    apiFetch.mockImplementation((url) => {
      if (url.includes('/things/')) return Promise.resolve(ok(THING));
      if (/\/collections\/[^/]+\//.test(url)) return Promise.resolve(ok(COLLECTION));
      return Promise.resolve(ok([]));
    });
  });

  test.each([
    ['adding a thing', '/stall/COL001/add', '/stall/:code/add', <AddThingPage />, 'add-thing'],
    ['editing a thing', '/things/THG001/edit', '/things/:thingCode/edit', <EditThingPage />, null],
    ['creating a group', '/stall/new', '/stall/new', <CreateCollectionPage />, 'create-collection'],
    ['editing a group', '/stall/COL001/edit', '/stall/:code/edit', <EditCollectionPage />, null],
  ])('%s: invalid and heard', async (_, url, route, page) => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <Announcer />
        <button type="button">Elsewhere</button>
        <Routes>
          <Route path={route} element={page} />
          <Route path="*" element={<div />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    const title = await screen.findByRole('textbox', { name: /^Title/ });
    expect(title).toHaveAttribute('aria-invalid', 'false');
    act(() => title.focus());
    fireEvent.change(title, { target: { value: '' } });
    expect(announced()).toBe('');

    // On to another control: after a bare `blur()` jsdom says the document has no focus.
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());

    const message = document.getElementById(`${title.id}-error`)?.textContent;
    expect(message).toMatch(/title/i);
    expect(title).toHaveAttribute('aria-invalid', 'true');
    await hears(message);
  });
});
