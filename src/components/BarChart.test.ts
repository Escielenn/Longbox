/** The column chart's value axis (F9): clean steps from 0 to a round number at or above the largest value. */
import { describe, expect, it } from 'vitest';
import { valueTicks } from './BarChart';

describe('the value axis', () => {
  it('steps in ones, twos, fives and tens, about four steps high', () => {
    expect(valueTicks(1)).toEqual([0, 1]);
    expect(valueTicks(3)).toEqual([0, 1, 2, 3]);
    expect(valueTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(valueTicks(12)).toEqual([0, 5, 10, 15]);
    expect(valueTicks(64)).toEqual([0, 20, 40, 60, 80]);
    expect(valueTicks(1234)).toEqual([0, 500, 1000, 1500]);
  });

  it('still has a scale with nothing to show', () => {
    expect(valueTicks(0)).toEqual([0, 1]);
  });
});
