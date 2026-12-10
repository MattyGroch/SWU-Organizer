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

  it('drops a held row where its height lands among the others', () => {
    const onReorder = vi.fn();
    render(<DonorOrderList donors={donors} onReorder={onReorder} />);
    const rows = screen.getAllByRole('listitem');
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({ top: i * 40, height: 40, left: 0, width: 200 }) as DOMRect;
      row.setPointerCapture = () => {};
    });
    const first = rows[0]!;
    // Pick up Alpha with the mouse, then carry it below Bravo's middle but above Charlie's.
    fireEvent.pointerDown(first, { pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(first, { pointerType: 'mouse', clientX: 10, clientY: 70 });
    expect(onReorder).toHaveBeenLastCalledWith(['b', 'a', 'c']);
  });
});
