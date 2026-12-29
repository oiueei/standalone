import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router';
import { describe, test, expect } from 'vitest';
import useArrivalNotice, { arrivalState } from './useArrivalNotice';
import Toast from '../components/Toast';
import i18n from '../i18n';
import { switchLanguage } from '../test/settle';

/**
 * The green notice a page shows for what was done on the one before: handed over in the
 * navigation state, read once, and taken out of the state so that neither a reload nor the
 * back button says it again.
 */
function Destination({ other = null }) {
  const location = useLocation();
  const navigate = useNavigate();
  const arrival = useArrivalNotice(other);
  return (
    <>
      <h1>Destination</h1>
      <Toast
        toast={arrival.toast}
        focus={false}
        focusOnArrival={arrival.focusOnArrival}
        onClose={arrival.close}
      />
      <output data-testid="state">{JSON.stringify(location.state)}</output>
      <output data-testid="url">{location.pathname + location.search + location.hash}</output>
      <button type="button" onClick={() => navigate('/elsewhere')}>
        Away
      </button>
    </>
  );
}

function Elsewhere() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      Back
    </button>
  );
}

const open = (state, props) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/there', search: '?a=1', hash: '#b', state }]}>
      <Routes>
        <Route path="/there" element={<Destination {...props} />} />
        <Route path="/elsewhere" element={<Elsewhere />} />
      </Routes>
    </MemoryRouter>
  );

const THING = '{"en": "Cradle", "es": "Cuna"}';

describe('useArrivalNotice', () => {
  test('says it, with the focus, and names the thing in the reader’s language', async () => {
    await switchLanguage(i18n, 'es');
    open(arrivalState('ownerBookings.reservationCancelled', { thing: THING }));

    const notice = screen.getByRole('group', { name: /Cuna/ });
    expect(notice).toHaveFocus();
    await switchLanguage(i18n, 'en');
  });

  test.each([
    [
      'en',
      'Thing deleted: Cradle.',
      'Collection deleted: Toys.',
      'You’ve left Toys.',
      'You’ve left this collection.',
      'Lele is no longer in the group.',
    ],
    [
      'es',
      'Cosa eliminada: Cuna.',
      'Colección eliminada: Toys.',
      'Has salido de Toys.',
      'Has salido de esta colección.',
      'Lele ya no está en el grupo.',
    ],
    [
      'ca',
      'Cosa eliminada: Cuna.',
      'Col·lecció eliminada: Toys.',
      'Has sortit de Toys.',
      'Has sortit d’aquesta col·lecció.',
      'Lele ja no és al grup.',
    ],
  ])('words each in %s', async (language, ...sentences) => {
    await switchLanguage(i18n, language);
    const said = [
      ['deleteThing.deleted', { thing: THING }],
      ['deleteCollection.deleted', { collection: 'Toys' }],
      ['leaveCollection.left', { collection: 'Toys' }],
      ['leaveCollection.leftThis'],
      ['removeGuest.removed', { name: 'Lele' }],
    ].map(([key, values]) => {
      const { unmount } = open(arrivalState(key, values));
      const text = document.querySelector('.toast-notice').textContent.replace(/'/g, '’');
      unmount();
      return text;
    });
    sentences.forEach((sentence, i) => expect(said[i]).toContain(sentence));
    await switchLanguage(i18n, 'en');
  });

  test('keeps whatever else the state and the address carry', () => {
    open({ ...arrivalState('collectionPage.saved'), backPath: '/x' });

    expect(screen.getByTestId('state')).toHaveTextContent('{"backPath":"/x"}');
    expect(screen.getByTestId('url')).toHaveTextContent('/there?a=1#b');
  });

  test('does not say it again on coming back to the page', () => {
    open(arrivalState('collectionPage.saved'));
    expect(screen.getByTestId('state')).toHaveTextContent('null');

    fireEvent.click(screen.getByRole('button', { name: 'Away' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByRole('heading', { name: 'Destination' })).toBeInTheDocument();
    expect(screen.queryByText('Changes saved.')).toBeNull();
  });

  test('gives way to what the page itself has to say, for good', () => {
    const other = { type: 'error', message: 'No luck.' };
    open(arrivalState('collectionPage.saved'), { other });

    expect(screen.getByText('No luck.')).toBeInTheDocument();
    expect(screen.queryByText('Changes saved.')).toBeNull();
  });

  test('says nothing on a page opened any other way', () => {
    open(undefined);
    expect(screen.queryByRole('group')).toBeNull();
  });
});
