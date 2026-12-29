import { StrictMode } from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { pageArrives, settle } from './settle';
import { resetModules } from './resetModules';

/**
 * Saving the profile or a thing, deleting, leaving a group and removing someone end on
 * another page, which says what happened in its green notice, with the focus on it. Run on
 * the whole app: each destination has to have a place for the notice, and the route's focus
 * reset must leave it the focus.
 */
const THING = {
  code: 'THG001',
  type: 'GIFT_THING',
  status: 'ACTIVE',
  owner: 'FOUN01',
  can_manage: true,
  collection_code: 'COL001',
  collection_kind: 'STALL',
  collection_allowed_thing_types: ['GIFT_THING'],
  headline: '{"en": "Cradle", "es": "Cuna"}',
  description: '',
  faqs: [],
};

const GROUP = {
  code: 'COL001',
  headline: 'Toys',
  kind: 'STALL',
  mode: 'PROPRIETARY',
  status: 'ACTIVE',
  visibility: 'PRIVATE',
  owner: 'FOUN01',
  owner_name: 'Lala',
  is_curator: true,
  co_owners: [],
  tags: [],
  invites: [{ code: 'MEM001', name: 'Lele' }],
  allowed_thing_types: ['GIFT_THING'],
  things: [],
};

const ME = { code: 'FOUN01', name: 'Lala', email: 'lala@your-domain.test' };

let thing;

const answer = (body) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve(body),
  clone() {
    return answer(body);
  },
});

globalThis.fetch = vi.fn((url, options) => {
  const path = String(url);
  if (options?.method && options.method !== 'GET') return Promise.resolve(answer({}));
  if (path.includes('/auth/me/')) return Promise.resolve(answer(ME));
  if (path.includes('/things/THG001/faq/')) return Promise.resolve(answer([]));
  if (path.includes('/things/THG001/transfers/')) return Promise.resolve(answer({}));
  if (path.includes('/things/THG001/')) return Promise.resolve(answer(thing));
  if (path.includes('/inbox/') || path.includes('invit')) return Promise.resolve(answer([]));
  if (path.includes('/collections/COL001/')) return Promise.resolve(answer(GROUP));
  if (path.includes('/collections/')) return Promise.resolve(answer({ results: [], next: null }));
  if (path.includes('/users/')) return Promise.resolve(answer(ME));
  return Promise.resolve(answer({}));
});
window.scrollTo = vi.fn();

const at = (url, state = null) =>
  window.history.pushState({ usr: state, key: 'start', idx: 0 }, '', url);

beforeEach(async () => {
  thing = THING;
  localStorage.clear();
  localStorage.setItem('userCode', 'FOUN01');
  vi.clearAllMocks();
  await resetModules();
});
afterEach(async () => {
  await settle(globalThis.fetch);
  at('/');
});

async function mount(url, state) {
  at(url, state);
  const { default: App } = await import('../App');
  const view = render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  await pageArrives(globalThis.fetch);
  return view;
}

const press = async (name) => {
  const button = await screen.findByRole('button', { name });
  await settle(globalThis.fetch);
  fireEvent.click(button);
};

async function expectNotice(sentence, path) {
  await pageArrives(globalThis.fetch);
  const notice = await screen.findByRole('group', { name: `Done ${sentence}` });
  await settle(globalThis.fetch);
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(window.location.pathname).toBe(path);
  expect(notice).toHaveFocus();
  expect(notice.closest('.notice-slot')).not.toBeNull();
  return notice;
}

const editName = async () => {
  const field = await screen.findByRole('textbox', { name: /^Public name/ });
  await settle(globalThis.fetch);
  fireEvent.change(field, { target: { value: 'Lala B.' } });
};

describe('the notice on the page arrived at', () => {
  test.each([
    ['Home', null, '/'],
    ['a collection', '/stall/COL001', '/stall/COL001'],
    ['a thing in a collection', '/stall/COL001/things/THG001', '/stall/COL001/things/THG001'],
    ['a thing on its own', '/things/THG001', '/things/THG001'],
  ])('saving the profile, back to %s', async (_, backPath, path) => {
    if (path === '/things/THG001') thing = { ...THING, collection_code: null };
    await mount('/me/edit', backPath && { backPath, backLabel: 'Back there' });
    await editName();
    await press('Save');

    await expectNotice('Changes saved.', path);
  });

  test('saving a thing that is in no collection', async () => {
    thing = { ...THING, collection_code: null, collection_kind: null };
    await mount('/things/THG001/edit');
    await screen.findByDisplayValue(THING.headline);
    fireEvent.change(document.querySelector('#edit-thing-description'), {
      target: { value: 'Edited.' },
    });
    await press('Save');

    await expectNotice('Changes saved.', '/');
  });

  test.each([
    ['Home', null, '/'],
    ['its collection', { backPath: '/stall/COL001', backLabel: 'Toys' }, '/stall/COL001'],
  ])('deleting a thing, back to %s', async (_, state, path) => {
    await mount('/things/THG001/delete', state);
    await press('Delete');

    await expectNotice('Thing deleted: Cradle.', path);
  });

  test('deleting a collection', async () => {
    await mount('/stall/COL001/delete');
    await press('Delete');

    await expectNotice('Collection deleted: Toys.', '/');
  });

  test.each([
    ['from the group', { headline: 'Toys' }],
    ['by its address', null],
  ])('leaving a group, reached %s', async (_, state) => {
    await mount('/stall/COL001/leave', state);
    await press('Leave the group');

    await expectNotice("You've left Toys.", '/');
  });

  test('removing someone', async () => {
    await mount('/stall/COL001/invites/remove', { guestCode: 'MEM001', guestName: 'Lele' });
    await press('Remove');

    const notice = await expectNotice('Lele is no longer in the group.', '/stall/COL001/invites');
    fireEvent.keyDown(notice, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  test('inviting after removing shows the invitation’s notice alone', async () => {
    await mount('/stall/COL001/invites/remove', { guestCode: 'MEM001', guestName: 'Lele' });
    await press('Remove');
    await expectNotice('Lele is no longer in the group.', '/stall/COL001/invites');

    fireEvent.change(screen.getByRole('textbox', { name: /email/i }), {
      target: { value: 'lili@your-domain.test' },
    });
    await press('Invite');

    await waitFor(() => expect(document.querySelectorAll('.toast-notice')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/no longer in the group/)).toBeNull());
  });

  test('closing it leaves the title focused, and reloading does not say it again', async () => {
    const first = await mount('/things/THG001/delete');
    await press('Delete');
    const notice = await expectNotice('Thing deleted: Cradle.', '/');
    expect(window.history.state?.usr ?? null).toBeNull();

    fireEvent.keyDown(notice, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());

    // A reload reads the same history entry again.
    first.unmount();
    await resetModules();
    const { default: App } = await import('../App');
    render(<App />);
    await pageArrives(globalThis.fetch);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.toast-notice')).toBeNull();
  });

  test.each([
    ['deleting a thing', '/things/THG001/delete', null, '/'],
    ['deleting a collection', '/stall/COL001/delete', null, '/stall/COL001/edit'],
    ['leaving a group', '/stall/COL001/leave', null, '/stall/COL001'],
    [
      'removing someone',
      '/stall/COL001/invites/remove',
      { guestCode: 'MEM001' },
      '/stall/COL001/invites',
    ],
  ])('cancelling %s shows none', async (_, url, state, path) => {
    await mount(url, state);
    await press('Cancel');

    await waitFor(() => expect(window.location.pathname).toBe(path));
    await pageArrives(globalThis.fetch);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.toast-notice')).toBeNull();
  });
});
