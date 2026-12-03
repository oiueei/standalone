import { render } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';

// The HDS icon the classes are read off, watched: the rest of hds-react is the real one.
vi.mock('hds-react', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, IconCamera: vi.fn(actual.IconCamera) };
});

import { IconCamera } from 'hds-react';
import { IconGeneral, IconQrCode } from './OiueeiIcons';

const readsAt = (size) => IconCamera.mock.calls.filter(([props]) => props.size === size).length;

describe('OiueeiIcons read the HDS classes once per size', () => {
  test('many renders of one size read them once, and another size reads its own once', () => {
    const { rerender } = render(<IconGeneral size="m" />);
    rerender(<IconGeneral size="medium" />);
    render(<IconQrCode size="m" />);
    render(<IconGeneral size="xl" />);
    render(<IconGeneral size="xl" />);

    expect(readsAt('medium')).toBe(1);
    expect(readsAt('extraLarge')).toBe(1);
  });

  test('the classes are still HDS’s own for that size', () => {
    const { container } = render(<IconGeneral size="l" />);
    const hds = render(<IconCamera size="large" />).container.querySelector('svg');

    expect(container.querySelector('svg').getAttribute('class')).toBe(hds.getAttribute('class'));
  });
});
