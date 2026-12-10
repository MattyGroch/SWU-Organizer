import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DonorOrderList } from './DonorOrderList';

const donors = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Bravo' },
  { id: 'c', name: 'Charlie' },
];

describe('DonorOrderList', () => {
  it('numbers the decks in rank order', () => {
    render(<DonorOrderList donors={donors} onReorder={() => {}} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent?.replace('⠿', ''))).toEqual([
      '1Alpha',
      '2Bravo',
      '3Charlie',
    ]);
  });

  it('moves a deck with the arrow keys on its grip, and stops at the ends', () => {
    const onReorder = vi.fn();
    render(<DonorOrderList donors={donors} onReorder={onReorder} />);
    fireEvent.keyDown(screen.getByRole('button', { name: /Reorder Charlie/ }), { key: 'ArrowUp' });
    expect(onReorder).toHaveBeenLastCalledWith(['a', 'c', 'b']);
    onReorder.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: /Reorder Alpha/ }), { key: 'ArrowUp' });
    expect(onReorder).not.toHaveBeenCalled();
  });
});
