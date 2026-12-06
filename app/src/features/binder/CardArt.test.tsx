import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { writeLeaderBackArt } from '~/data/binderSettings';
import { db } from '~/data/db';
import type { CatalogCard } from '~/domain/catalog';

import { CardArt } from './CardArt';

const krennic: CatalogCard = {
  base: 1,
  name: 'Director Krennic',
  type: 'Leader',
  aspects: [],
  doubleSided: true,
  printings: [{ num: '001', variant: 'normal' }],
};

const image = (container: HTMLElement) => container.querySelector('img')!;

describe('CardArt', () => {
  beforeEach(async () => {
    await db.meta.clear();
  });

  it('turns a landscape leader front upright by default', () => {
    const { container } = render(<CardArt setKey="SOR" num="001" card={krennic} />);
    expect(image(container)).toHaveAttribute('src', '/card-art/SOR/001.png');
    expect(image(container)).toHaveAttribute('data-rotated', 'true');
  });

  it('shows the portrait back, unturned, when preferred', async () => {
    await writeLeaderBackArt(true);
    const { container } = render(<CardArt setKey="SOR" num="001" card={krennic} />);
    await waitFor(() => expect(image(container)).toHaveAttribute('src', '/card-art/SOR/001-b.png'));
    expect(image(container)).toHaveAttribute('data-rotated', 'false');
  });

  it('falls back to the turned front when the back will not load', async () => {
    await writeLeaderBackArt(true);
    const { container } = render(<CardArt setKey="SOR" num="001" card={krennic} />);
    await waitFor(() => expect(image(container).getAttribute('src')).toMatch(/-b\.png$/));
    fireEvent.error(image(container));
    await waitFor(() => expect(image(container)).toHaveAttribute('src', '/card-art/SOR/001.png'));
    expect(image(container)).toHaveAttribute('data-rotated', 'true');
  });

  it('leaves a unit alone', () => {
    const unit: CatalogCard = { ...krennic, type: 'Unit', doubleSided: undefined };
    const { container } = render(<CardArt setKey="SOR" num="001" card={unit} />);
    expect(image(container)).toHaveAttribute('data-rotated', 'false');
  });
});
