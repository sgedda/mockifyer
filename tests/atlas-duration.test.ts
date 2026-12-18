import { formatAtlasDurationMs, roundAtlasDurationMs } from '@sgedda/mockifyer-core';

describe('formatAtlasDurationMs', () => {
  it('rounds float noise to whole ms when ≥ 10ms', () => {
    expect(formatAtlasDurationMs(99.64200000000001)).toBe('100ms');
    expect(roundAtlasDurationMs(99.64200000000001)).toBe(100);
    expect(formatAtlasDurationMs(10.4)).toBe('10ms');
  });

  it('keeps one decimal below 10ms', () => {
    expect(formatAtlasDurationMs(1.234)).toBe('1.2ms');
    expect(formatAtlasDurationMs(9.96)).toBe('10ms');
    expect(formatAtlasDurationMs(0)).toBe('0ms');
  });
});
