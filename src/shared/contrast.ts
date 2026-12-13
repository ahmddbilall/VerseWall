import type { TextStyle } from './types';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ContrastCheckResult {
  arabicRatio: number;
  englishRatio: number;
  referenceRatio: number;
  minRatio: number;
  hasWarning: boolean;
  hasArabic: boolean;
  suggestedTextColor: '#FFFFFF' | '#111111';
  suggestedBackdropStrength: number | null;
}

export function parseHexColor(hex: string): RgbColor | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m || !m[1]) return null;
  const intVal = parseInt(m[1], 16);
  return {
    r: (intVal >> 16) & 0xff,
    g: (intVal >> 8) & 0xff,
    b: intVal & 0xff,
  };
}

export function relativeLuminance(rgb: RgbColor): number {
  const toLinear = (channel: number): number => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Applies a dark backdrop of given opacity (0..1) over an RGB background color.
 */
export function applyDarkBackdrop(bg: RgbColor, backdropStrength: number): RgbColor {
  const alpha = Math.max(0, Math.min(1, backdropStrength));
  const keep = 1 - alpha;
  return {
    r: bg.r * keep,
    g: bg.g * keep,
    b: bg.b * keep,
  };
}

export function applyLightBackdrop(bg: RgbColor, backdropStrength: number): RgbColor {
  const alpha = Math.max(0, Math.min(1, backdropStrength));
  const keep = 1 - alpha;
  return {
    r: bg.r * keep + 246 * alpha,
    g: bg.g * keep + 243 * alpha,
    b: bg.b * keep + 234 * alpha,
  };
}

function applyTextScrim(bg: RgbColor, backdropStrength: number, textColor: string): RgbColor {
  const textRgb = parseHexColor(textColor) ?? { r: 255, g: 255, b: 255 };
  const scrimAlpha = 0.08 + Math.max(0, Math.min(0.8, backdropStrength)) * 0.92;
  const isLightText = relativeLuminance(textRgb) > 0.5;
  return isLightText ? applyDarkBackdrop(bg, scrimAlpha) : applyLightBackdrop(bg, scrimAlpha);
}

/**
 * Suggests white (#FFFFFF) or near-black (#111111) text color for maximum contrast
 * against an average region color.
 */
export function pickSuggestedTextColor(avgBg: RgbColor): '#FFFFFF' | '#111111' {
  const white: RgbColor = { r: 255, g: 255, b: 255 };
  const nearBlack: RgbColor = { r: 17, g: 17, b: 17 };
  return contrastRatio(white, avgBg) >= contrastRatio(nearBlack, avgBg) ? '#FFFFFF' : '#111111';
}

/**
 * Checks Arabic at 7:1 and Latin text at 4.5:1 against the scrimmed text region.
 */
export function checkTextStyleContrast(
  avgBg: RgbColor,
  style: Pick<TextStyle, 'arabicColor' | 'englishColor' | 'referenceColor' | 'backdropStrength'> & {
    hasArabic?: boolean;
  },
): ContrastCheckResult {
  const effectiveBg = applyTextScrim(avgBg, style.backdropStrength, style.arabicColor);
  const fallback: RgbColor = { r: 255, g: 255, b: 255 };

  const arabicRgb = parseHexColor(style.arabicColor) ?? fallback;
  const englishRgb = parseHexColor(style.englishColor) ?? fallback;
  const referenceRgb = parseHexColor(style.referenceColor) ?? fallback;

  const arabicRatio = contrastRatio(arabicRgb, effectiveBg);
  const englishRatio = contrastRatio(englishRgb, effectiveBg);
  const referenceRatio = contrastRatio(referenceRgb, effectiveBg);
  const hasArabic = style.hasArabic ?? true;
  const minRatio = hasArabic
    ? Math.min(arabicRatio, englishRatio, referenceRatio)
    : Math.min(englishRatio, referenceRatio);
  const hasWarning = (hasArabic && arabicRatio < 7) || englishRatio < 4.5 || referenceRatio < 4.5;

  let suggestedBackdropStrength: number | null = null;
  if (hasWarning) {
    for (let s = Math.ceil(style.backdropStrength * 20) / 20; s <= 0.8 + 1e-6; s += 0.05) {
      const clamped = Math.min(0.8, Number(s.toFixed(2)));
      const darkened = applyTextScrim(avgBg, clamped, style.arabicColor);
      if (
        (!hasArabic || contrastRatio(arabicRgb, darkened) >= 7) &&
        contrastRatio(englishRgb, darkened) >= 4.5 &&
        contrastRatio(referenceRgb, darkened) >= 4.5
      ) {
        suggestedBackdropStrength = clamped;
        break;
      }
    }
  }

  return {
    arabicRatio,
    englishRatio,
    referenceRatio,
    minRatio,
    hasWarning,
    hasArabic,
    suggestedTextColor: pickSuggestedTextColor(effectiveBg),
    suggestedBackdropStrength,
  };
}
