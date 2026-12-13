import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE } from '../src/shared/types';

describe('M0 baseline', () => {
  it('has expected default text style', () => {
    expect(DEFAULT_TEXT_STYLE.arabicColor).toBe('#F7F3E8');
    expect(DEFAULT_TEXT_STYLE.backdropStrength).toBe(0.45);
    expect(DEFAULT_TEXT_STYLE.fontScale).toBe(1);
    expect(DEFAULT_TEXT_STYLE.showTranslatorCredit).toBe(false);
  });
});
