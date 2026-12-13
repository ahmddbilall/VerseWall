import { describe, expect, it } from 'vitest';
import { checkTextStyleContrast } from '../src/shared/contrast';
import {
  computeCoverCrop,
  computeVerseLayout,
  LAYOUT_FONTS,
  NoFitError,
  wrapAndBalanceText,
  type MeasureTextWidthFn,
} from '../src/shared/layout';
import { DEFAULT_TEXT_STYLE } from '../src/shared/types';

const mockMeasure: MeasureTextWidthFn = (text, font) => {
  const factor = font.family === LAYOUT_FONTS.arabicFamily ? 0.56 : 0.52;
  return text.length * font.sizePx * factor;
};

describe('layout, wrapping, cover crop, and contrast', () => {
  it('balances wrapped lines without increasing line count', () => {
    const text = 'One two three four five six seven eight nine ten eleven twelve';
    const font = { sizePx: 30, lineHeight: 1.4, family: LAYOUT_FONTS.englishFamily };
    const balanced = wrapAndBalanceText(text, 420, font, mockMeasure);
    expect(balanced.lines.length).toBeGreaterThan(1);
    expect(balanced.blockWidth).toBeLessThanOrEqual(420);
    const widths = balanced.lines.map((l) => l.width);
    const spread = Math.max(...widths) - Math.min(...widths);
    expect(spread).toBeLessThan(180);
  });

  it('centers text blocks inside safe bounds across landscape, ultrawide, and portrait', () => {
    const resolutions: [number, number][] = [
      [1366, 768],
      [1920, 1080],
      [5120, 1440],
      [1080, 1920],
      [2160, 3840],
    ];

    for (const [width, height] of resolutions) {
      const layout = computeVerseLayout({
        width,
        height,
        verse: {
          arabic: 'هَٰذَا نَصٌّ عَرَبِيٌّ تَجْرِيبِيٌّ قَصِيرٌ',
          english: 'Demo short placeholder text for layout testing.',
          reference: 'DEMO',
          translatorCredit: 'Demo source',
        },
        style: DEFAULT_TEXT_STYLE,
        measureWidth: mockMeasure,
      });

      expect(Math.abs(layout.blockBounds.centerX - width / 2)).toBeLessThanOrEqual(width * 0.01);
      expect(Math.abs(layout.blockBounds.centerY - height * 0.46)).toBeLessThanOrEqual(
        height * 0.01,
      );
      expect(layout.blockBounds.width).toBeLessThanOrEqual(layout.safeBounds.width + 0.5);
      expect(layout.blockBounds.height).toBeLessThanOrEqual(layout.safeBounds.height + 0.5);
      expect(layout.blockBounds.left).toBeGreaterThanOrEqual(layout.safeBounds.left - 0.5);
      expect(layout.blockBounds.top).toBeGreaterThanOrEqual(layout.safeBounds.top - 0.5);
    }
  });

  it('scales down via fit loop and throws NoFitError when text still overflows at 0.5', () => {
    const longEnglish = Array.from({ length: 45 }, () => 'placeholder').join(' ');
    const fitted = computeVerseLayout({
      width: 1920,
      height: 1080,
      verse: {
        arabic: 'كَلِمَةٌ '.repeat(22).trim(),
        english: longEnglish,
        reference: 'DEMO',
      },
      style: DEFAULT_TEXT_STYLE,
      measureWidth: mockMeasure,
    });
    expect(fitted.fitFactor).toBeLessThan(1.0);
    expect(fitted.fitFactor).toBeGreaterThanOrEqual(0.5);

    const impossible = Array.from({ length: 900 }, () => 'overflow').join(' ');
    expect(() =>
      computeVerseLayout({
        width: 1920,
        height: 1080,
        verse: {
          arabic: null,
          english: impossible,
          reference: null,
        },
        style: DEFAULT_TEXT_STYLE,
        measureWidth: mockMeasure,
      }),
    ).toThrow(NoFitError);
  });

  it('uses the focal anchor for primary text and detects left-to-right primary text', () => {
    const layout = computeVerseLayout({
      width: 1920,
      height: 1080,
      verse: {
        arabic: 'Primary text in English',
        english: 'الترجمة العربية',
        reference: null,
      },
      style: DEFAULT_TEXT_STYLE,
      measureWidth: mockMeasure,
      textAnchor: { x: 0.6, y: 0.55 },
    });
    expect(layout.arabic?.direction).toBe('ltr');
    expect(layout.english.direction).toBe('rtl');
    expect(layout.blockBounds.centerX).toBeCloseTo(1920 * 0.6, 0);
    expect(layout.blockBounds.centerY).toBeCloseTo(1080 * 0.55, 0);
  });

  it('omits arabic and credit blocks when null or disabled', () => {
    const layout = computeVerseLayout({
      width: 1920,
      height: 1080,
      verse: {
        arabic: null,
        english: 'English-only user note',
        reference: 'User',
        translatorCredit: 'Should be hidden',
      },
      style: { ...DEFAULT_TEXT_STYLE, showTranslatorCredit: false },
      measureWidth: mockMeasure,
    });
    expect(layout.arabic).toBeNull();
    expect(layout.credit).toBeNull();
    expect(layout.reference).not.toBeNull();
  });

  it('clamps focal-point cover crops cleanly inside 6000x4000 source dimensions', () => {
    const cases: [number, number, number, number][] = [
      [1920, 1080, 0.5, 0.5],
      [5120, 1440, 0.0, 0.0],
      [1080, 1920, 1.0, 1.0],
      [2160, 3840, 0.25, 0.75],
    ];
    for (const [tw, th, fx, fy] of cases) {
      const crop = computeCoverCrop(6000, 4000, tw, th, fx, fy);
      expect(crop.sx).toBeGreaterThanOrEqual(0);
      expect(crop.sy).toBeGreaterThanOrEqual(0);
      expect(crop.sx + crop.sw).toBeLessThanOrEqual(6000 + 1e-6);
      expect(crop.sy + crop.sh).toBeLessThanOrEqual(4000 + 1e-6);
    }
  });

  it('zooms the cover crop toward the selected focal point', () => {
    const normal = computeCoverCrop(6000, 4000, 1920, 1080, 0.5, 0.5);
    const zoomed = computeCoverCrop(6000, 4000, 1920, 1080, 0.5, 0.5, 2);
    expect(zoomed.sw).toBeLessThan(normal.sw);
    expect(zoomed.sh).toBeLessThan(normal.sh);
    expect(zoomed.scale).toBe(2 * normal.scale);
  });

  it('flags contrast issues and offers backdrop or color fixes for either text polarity', () => {
    const lowContrast = checkTextStyleContrast(
      { r: 240, g: 240, b: 240 },
      {
        arabicColor: '#FFFFFF',
        englishColor: '#F2F2F2',
        referenceColor: '#F2F2F2',
        backdropStrength: 0.1,
      },
    );
    expect(lowContrast.hasWarning).toBe(true);
    expect(lowContrast.minRatio).toBeLessThan(4.5);
    expect(lowContrast.suggestedTextColor).toBe('#111111');
    expect(lowContrast.suggestedBackdropStrength).toBeGreaterThan(0.1);

    const highContrast = checkTextStyleContrast(
      { r: 240, g: 240, b: 240 },
      {
        arabicColor: '#FFFFFF',
        englishColor: '#F2F2F2',
        referenceColor: '#F2F2F2',
        backdropStrength: 0.65,
      },
    );
    expect(highContrast.hasWarning).toBe(false);
    expect(highContrast.minRatio).toBeGreaterThanOrEqual(4.5);

    const lightScrim = checkTextStyleContrast(
      { r: 32, g: 42, b: 58 },
      {
        arabicColor: '#19213A',
        englishColor: '#19213A',
        referenceColor: '#19213A',
        backdropStrength: 0.8,
      },
    );
    expect(lightScrim.hasWarning).toBe(false);
    expect(lightScrim.arabicRatio).toBeGreaterThanOrEqual(7);
  });
});
