import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));
vi.mock('../utils/uploadPdf', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadPdf: vi.fn(),
}));

import { apiFetch } from '../services/api';
import { uploadPdf } from '../utils/uploadPdf';
import AddThingPage from '../pages/AddThingPage';
import EditThingPage from '../pages/EditThingPage';
import ThingInfoRows from '../components/ThingInfoRows';
import en from '../i18n/locales/en.json';
import { settle } from './settle';
import declarePalette from './declarePalette';

// Save waits until something differs: a field these tests do not judge is edited.
const editDescription = () =>
  fireEvent.change(document.querySelector('#edit-thing-description'), {
    target: { value: 'Edited.' },
  });

/**
 * A thing's «Instructions»: an optional PDF its managers upload in the form, and a
 * link on the thing's page for whoever the server serves it to.
 */
const ok = (data) => ({ ok: true, status: 200, json: () => Promise.resolve(data) });
const URL_OF_DOC = 'https://bucket.your-domain.test/documents/guide.pdf';

function setApi({ collection = {}, thing = {} } = {}) {
  apiFetch.mockImplementation((url, opts = {}) => {
    const method = opts.method || 'GET';
    if (method === 'POST') return Promise.resolve(ok({ code: 'NEW001' }));
    if (method === 'PATCH') return Promise.resolve(ok({}));
    if (/\/collections\/[^/]+\//.test(url)) return Promise.resolve(ok(collection));
    if (/\/things\/[^/]+\//.test(url)) return Promise.resolve(ok(thing));
    return Promise.resolve(ok({}));
  });
}

const sentBody = (method) => {
  const call = apiFetch.mock.calls.find(([, o]) => o?.method === method);
  return call && JSON.parse(call[1].body);
};

async function renderAdd() {
  setApi({ collection: { kind: 'STALL', mode: 'PROPRIETARY' } });
  const view = render(
    <MemoryRouter initialEntries={['/collections/COL001/add']}>
      <Routes>
        <Route path="/collections/:code/add" element={<AddThingPage />} />
        <Route path="*" element={<div />} />
      </Routes>
    </MemoryRouter>
  );
  await settle(apiFetch);
  return view;
}

async function renderEdit(thing) {
  setApi({ thing: { code: 'THG001', type: 'GIFT_THING', headline: 'Cake', ...thing } });
  const view = render(
    <MemoryRouter initialEntries={['/things/THG001/edit']}>
      <Routes>
        <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
        <Route path="*" element={<div />} />
      </Routes>
    </MemoryRouter>
  );
  await settle(apiFetch);
  return view;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'ABC123');
  declarePalette({
    color_01: 'bus',
    color_02: 'suomenlinna-light',
    color_03: 'copper',
    color_04: 'black',
    color_05: 'white',
    color_06: 'white',
  });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the form', () => {
  test('a PDF picked when adding travels as instructions_doc', async () => {
    uploadPdf.mockResolvedValue({ publicId: 'oiueei/documents/guide', url: URL_OF_DOC });
    const { container } = await renderAdd();
    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Cake' },
    });
    const input = container.querySelector('input[type="file"][accept*="pdf"]');
    fireEvent.change(input, {
      target: { files: [new File(['%PDF-1.4'], 'guide.pdf', { type: 'application/pdf' })] },
    });
    await screen.findByRole('link', { name: en.upload.pdfView });

    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(sentBody('POST')).toBeTruthy());
    expect(sentBody('POST').instructions_doc).toBe('oiueei/documents/guide');
  });

  test('without one, nothing is sent', async () => {
    const { container } = await renderAdd();
    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Cake' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(sentBody('POST')).toBeTruthy());
    expect(sentBody('POST')).not.toHaveProperty('instructions_doc');
  });

  test('editing keeps the saved document, and removing it saves an empty key', async () => {
    await renderEdit({
      instructions_doc: 'oiueei/documents/guide',
      instructions_doc_url: URL_OF_DOC,
    });
    expect(await screen.findByRole('link', { name: en.upload.pdfView })).toHaveAttribute(
      'href',
      URL_OF_DOC
    );

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentBody('PATCH')).toBeTruthy());
    expect(sentBody('PATCH').instructions_doc).toBe('oiueei/documents/guide');
  });

  test('removing the saved document saves an empty key', async () => {
    await renderEdit({
      instructions_doc: 'oiueei/documents/guide',
      instructions_doc_url: URL_OF_DOC,
    });
    await screen.findByRole('link', { name: en.upload.pdfView });
    fireEvent.click(screen.getByRole('button', { name: en.upload.remove }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentBody('PATCH')).toBeTruthy());
    expect(sentBody('PATCH').instructions_doc).toBe('');
  });
});

describe('the thing’s page', () => {
  test('shows an Instructions link that opens the PDF in a new tab', () => {
    render(
      <ThingInfoRows
        thing={{ type: 'GIFT_THING', instructions_doc_url: URL_OF_DOC }}
        isDateBased={false}
      />
    );
    const link = screen.getByRole('link', { name: /Instructions/ });
    expect(link).toHaveAttribute('href', URL_OF_DOC);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  test.each([null, undefined, ''])('shows nothing when the url is %s', (value) => {
    render(
      <ThingInfoRows
        thing={{ type: 'GIFT_THING', instructions_doc_url: value }}
        isDateBased={false}
      />
    );
    expect(screen.queryByText(en.thingPage.instructionsLabel)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
