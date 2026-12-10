import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect } from 'vitest';

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => [] })),
  extractApiError: vi.fn(() => Promise.resolve('')),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import ThingLinkbox from '../components/ThingLinkbox';

/**
 * A card in a pool or a studio says the thing's own rules. The cards are painted from
 * a collection's summary of each thing (`CollectionThingSummarySerializer`), not from
 * the thing's page, so the payloads here have the summary's shape and nothing of the
 * page's: whatever the card says has to come from the summary.
 */
const summary = (fields) => ({
  code: 'THG001',
  owner: 'OWNER1',
  owner_name: 'Lala',
  headline: 'Thing',
  description: '',
  status: 'ACTIVE',
  fee: null,
  availability: null,
  available_today: null,
  units_free_today: null,
  in_negotiation: false,
  swap_offerable: false,
  next_available: null,
  paused_from: null,
  paused_until: null,
  location: '',
  condition: '',
  thumbnail_url: '',
  gallery_urls: [],
  tags: [],
  pending_booking: null,
  bookings: [],
  my_pending_booking: null,
  pending_questions: 0,
  can_manage: false,
  network_point: null,
  transfer_count: 0,
  units: 1,
  order_notice_days: 1,
  order_max_quantity: 1,
  asset_unit: 'DAY',
  asset_min: 1,
  asset_max: 1,
  asset_notice_hours: 0,
  asset_horizon_days: 60,
  deal: [],
  created: '2026-12-01T10:00:00Z',
  ...fields,
});

const renderCard = (thing) =>
  render(
    <MemoryRouter>
      <ThingLinkbox thing={thing} userCode="MEMBER" onUpdateThing={() => {}} />
    </MemoryRouter>
  );

describe('a card in a pool', () => {
  test('says how long a booking by the hour may be, its notice and its horizon', () => {
    renderCard(
      summary({
        type: 'ASSET_THING',
        headline: 'Van',
        asset_unit: 'HOUR',
        asset_min: 60,
        asset_max: 1440,
        asset_notice_hours: 2,
        asset_horizon_days: 30,
      })
    );

    expect(screen.getByText('From 1 hour to 24 hours per booking')).toBeInTheDocument();
    expect(screen.getByText('Book it at least 2 hours ahead')).toBeInTheDocument();
    expect(screen.getByText('Up to 30 days ahead')).toBeInTheDocument();
    expect(screen.queryByText('1 day per booking')).toBeNull();
  });
});

describe('a card in a studio', () => {
  test('says how far ahead to order and how many at most', () => {
    renderCard(
      summary({
        type: 'ORDER_THING',
        headline: 'Cheesecake',
        fee: '18.00',
        order_notice_days: 2,
        order_max_quantity: 4,
      })
    );

    expect(screen.getByText('Order it 2 days ahead')).toBeInTheDocument();
    expect(screen.getByText('Up to 4 per order')).toBeInTheDocument();
    expect(screen.queryByText('Can be ordered for the same day')).toBeNull();
  });
});
