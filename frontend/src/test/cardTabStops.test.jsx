import { render, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect } from 'vitest';

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({}) })),
  extractApiError: vi.fn(() => Promise.resolve('')),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import ThingLinkbox from '../components/ThingLinkbox';
import ImageCarousel from '../components/ImageCarousel';

/**
 * A card goes to its thing by one stop of Tab: the title. The photo (one, or a carousel's)
 * links to the same place for a pointer and stays out of the keyboard's way and out of the
 * screen reader's list of links.
 */
const thing = (images) => ({
  code: 'THG001',
  type: 'GIFT_THING',
  headline: 'Lamp',
  description: '',
  status: 'ACTIVE',
  owner: 'OWNER1',
  owner_name: 'Lele',
  thumbnail_url: images[0] || '',
  gallery_urls: images.slice(1),
  transfer_count: 0,
});

const renderCard = (images) =>
  render(
    <MemoryRouter>
      <ThingLinkbox
        thing={thing(images)}
        userCode="GUEST1"
        collectionCode="COL001"
        onUpdateThing={() => {}}
      />
    </MemoryRouter>
  );

const toThing = (container) =>
  [...container.querySelectorAll('a[href]')].filter((a) =>
    a.getAttribute('href').includes('/things/THG001')
  );
const inTabOrder = (links) => links.filter((a) => a.tabIndex >= 0);

describe.each([
  ['one photo', ['/a.jpg']],
  ['a gallery', ['/a.jpg', '/b.jpg']],
])('a card with %s', (_name, images) => {
  test('has one link to the thing in the order of Tab: the title', () => {
    const { container } = renderCard(images);

    const links = toThing(container);
    expect(links.length).toBe(2);
    const stops = inTabOrder(links);
    expect(stops).toHaveLength(1);
    expect(stops[0].closest('h3')).not.toBeNull();
  });

  test('the photo’s link is still a link for a pointer, and hidden from a screen reader', () => {
    const { container } = renderCard(images);

    const photo = toThing(container).find((a) => a.closest('h3') === null);
    expect(photo).toHaveAttribute('tabindex', '-1');
    expect(photo).toHaveAttribute('aria-hidden', 'true');
    expect(photo.querySelector('img')).not.toBeNull();
  });
});

describe('the buttons of a card’s carousel', () => {
  test('are out of the order of Tab but still work: a card with several photos has two stops', () => {
    const { container } = renderCard(['/a.jpg', '/b.jpg']);

    const arrows = [...container.querySelectorAll('.image-carousel-arrow')];
    expect(arrows).toHaveLength(2);
    expect(arrows.every((b) => b.tabIndex === -1 && !b.disabled)).toBe(true);

    const stops = [...container.querySelectorAll('a[href], button, [tabindex="0"]')].filter(
      (el) => el.tabIndex >= 0 && !el.disabled
    );
    // The title, and the action button of the card.
    expect(stops.filter((el) => el.closest('.image-carousel'))).toHaveLength(0);
    expect(stops).toHaveLength(2);
    expect(stops[0].closest('h3')).not.toBeNull();
  });

  test('a press still walks the gallery', () => {
    const { container } = renderCard(['/a.jpg', '/b.jpg']);
    fireEvent.click(container.querySelector('.image-carousel-arrow--next'));
    expect(container.querySelector('.image-carousel-image').getAttribute('src')).toBe('/b.jpg');
  });

  test('on a thing’s page (the detail variant) they stay in the order of Tab', () => {
    const { container } = render(
      <MemoryRouter>
        <ImageCarousel images={['/a.jpg', '/b.jpg']} alt="Lamp" />
      </MemoryRouter>
    );
    const arrows = [...container.querySelectorAll('.image-carousel-arrow')];
    expect(arrows.every((b) => b.tabIndex === 0)).toBe(true);
  });
});
