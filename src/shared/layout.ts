import type { TextStyle } from './types';

export interface LayoutVerseInput {
  arabic: string | null;
  english: string;
  reference: string | null;
  translatorCredit?: string | null;
}

export interface FontSpec {
  sizePx: number;
  lineHeight: number;
  family: string;
  weight?: string;
}

export type MeasureTextWidthFn = (text: string, font: FontSpec) => number;

export interface LayoutLine {
  text: string;
  width: number;
  x: number;
  y: number; // vertical center for textBaseline = 'middle'
}

export interface LayoutBlock {
  lines: LayoutLine[];
  font: FontSpec;
  color: string;
  direction: 'rtl' | 'ltr';
  top: number;
  height: number;
  width: number;
}

export interface ComputedLayout {
  width: number;
  height: number;
  u: number;
  fitFactor: number;
  effectiveScale: number;
  maxWidth: number;
  maxHeight: number;
  safeBounds: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  blockBounds: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
    centerX: number;
    centerY: number;
  };
  arabic: LayoutBlock | null;
  dividerY: number | null;
  english: LayoutBlock;
  reference: LayoutBlock | null;
  credit: LayoutBlock | null;
}

export interface TextAnchor {
  x: number;
  y: number;
}

export class NoFitError extends Error {
  readonly code = 'NO_FIT';
  constructor(message: string) {
    super(message);
    this.name = 'NoFitError';
  }
}

export const LAYOUT_FONTS = {
  arabicFamily: 'VerseWallArabic',
  arabicFallbackFamily: 'VerseWallArabicFallback',
  englishFamily: 'VerseWallEnglish',
} as const;

function clampValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getTextDirection(text: string | null | undefined): 'rtl' | 'ltr' {
  return text && /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u.test(text) ? 'rtl' : 'ltr';
}

export function formatCanvasFont(font: FontSpec): string {
  const weight = font.weight ? `${font.weight} ` : '';
  const familyList =
    font.family === LAYOUT_FONTS.englishFamily
      ? `"${font.family}", "${LAYOUT_FONTS.arabicFamily}"`
      : font.family === LAYOUT_FONTS.arabicFamily
        ? `"${font.family}", "${LAYOUT_FONTS.arabicFallbackFamily}"`
        : `"${font.family}"`;
  return `${weight}${font.sizePx.toFixed(2)}px ${familyList}`;
}

function wrapWordsGreedy(
  words: string[],
  maxWidth: number,
  font: FontSpec,
  measureWidth: MeasureTextWidthFn,
): { lines: string[]; maxLineWidth: number } {
  if (words.length === 0) {
    return { lines: [], maxLineWidth: 0 };
  }

  const spaceWidth = measureWidth(' ', font);
  const lines: string[] = [];
  let current = words[0]!;
  let currentWidth = measureWidth(current, font);
  let maxLineWidth = currentWidth;

  for (let i = 1; i < words.length; i++) {
    const word = words[i]!;
    const wordWidth = measureWidth(word, font);
    const candidateWidth = currentWidth + spaceWidth + wordWidth;
    if (candidateWidth <= maxWidth) {
      current = `${current} ${word}`;
      currentWidth = candidateWidth;
    } else {
      maxLineWidth = Math.max(maxLineWidth, currentWidth);
      lines.push(current);
      current = word;
      currentWidth = wordWidth;
    }
  }
  maxLineWidth = Math.max(maxLineWidth, currentWidth);
  lines.push(current);

  return { lines, maxLineWidth };
}

/**
 * Wraps text greedily against maxWidth, then balances line lengths by finding
 * the narrowest wrap width that keeps the exact same line count.
 */
export function wrapAndBalanceText(
  text: string,
  maxWidth: number,
  font: FontSpec,
  measureWidth: MeasureTextWidthFn,
): { lines: { text: string; width: number }[]; blockWidth: number } {
  const paragraphs = text.split(/\r?\n/);
  const resultLines: { text: string; width: number }[] = [];
  let overallMaxWidth = 0;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      continue;
    }

    const greedy = wrapWordsGreedy(words, maxWidth, font, measureWidth);
    let chosenLines = greedy.lines;

    if (greedy.lines.length > 1) {
      const targetLineCount = greedy.lines.length;
      const wordWidths = words.map((w) => measureWidth(w, font));
      let low = Math.max(...wordWidths);
      let high = Math.max(low, greedy.maxLineWidth);

      for (let iter = 0; iter < 16; iter++) {
        if (high - low <= 1) break;
        const mid = (low + high) / 2;
        const attempt = wrapWordsGreedy(words, mid, font, measureWidth);
        if (attempt.lines.length <= targetLineCount) {
          chosenLines = attempt.lines;
          high = mid;
        } else {
          low = mid;
        }
      }
    }

    for (const lineText of chosenLines) {
      const w = measureWidth(lineText, font);
      overallMaxWidth = Math.max(overallMaxWidth, w);
      resultLines.push({ text: lineText, width: w });
    }
  }

  return { lines: resultLines, blockWidth: overallMaxWidth };
}

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  scale: number;
}

export function computeCoverCrop(
  imageWidth: number,
  imageHeight: number,
  targetWidth: number,
  targetHeight: number,
  focalX: number,
  focalY: number,
  zoom = 1,
): CoverCropRect {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const scale = Math.max(targetWidth / imageWidth, targetHeight / imageHeight) * zoom;
  const sw = Math.min(imageWidth, targetWidth / scale);
  const sh = Math.min(imageHeight, targetHeight / scale);
  const cx = clamp(focalX, 0, 1) * imageWidth;
  const cy = clamp(focalY, 0, 1) * imageHeight;
  const sx = clamp(cx - sw / 2, 0, Math.max(0, imageWidth - sw));
  const sy = clamp(cy - sh / 2, 0, Math.max(0, imageHeight - sh));
  return { sx, sy, sw, sh, scale };
}

export function getSafeAreaLimits(
  width: number,
  height: number,
): {
  isPortrait: boolean;
  maxWidth: number;
  maxHeight: number;
  safeBounds: { left: number; top: number; width: number; height: number };
} {
  const isPortrait = height > width;
  const maxWidth = isPortrait
    ? 0.84 * width
    : Math.min(0.64 * width, 1.2 * Math.min(width, height));
  const maxHeight = 0.58 * height;
  return {
    isPortrait,
    maxWidth,
    maxHeight,
    safeBounds: {
      left: (width - maxWidth) / 2,
      top: 0.08 * height,
      width: maxWidth,
      height: 0.82 * height,
    },
  };
}

function buildFitFactors(minFactor = 0.5, step = 0.04): number[] {
  const factors: number[] = [];
  for (let f = 1.0; f >= minFactor - 1e-6; f -= step) {
    factors.push(Number(f.toFixed(4)));
  }
  const last = factors[factors.length - 1];
  if (last === undefined || last > minFactor + 1e-4) {
    factors.push(minFactor);
  }
  return factors;
}

export interface ComputeLayoutOptions {
  width: number;
  height: number;
  verse: LayoutVerseInput;
  style: TextStyle;
  measureWidth: MeasureTextWidthFn;
  textAnchor?: TextAnchor;
  minFitFactor?: number;
}

export function computeVerseLayout(options: ComputeLayoutOptions): ComputedLayout {
  const {
    width,
    height,
    verse,
    style,
    measureWidth,
    textAnchor = { x: 0.5, y: 0.46 },
    minFitFactor = 0.5,
  } = options;
  const u = Math.min(width, height) / 100;
  const { maxWidth, maxHeight, safeBounds } = getSafeAreaLimits(width, height);

  const arabicText = verse.arabic && verse.arabic.length > 0 ? verse.arabic : null;
  const refText = verse.reference && verse.reference.length > 0 ? verse.reference : null;
  const creditText =
    style.showTranslatorCredit && verse.translatorCredit && verse.translatorCredit.length > 0
      ? verse.translatorCredit
      : null;

  const fitFactors = buildFitFactors(minFitFactor, 0.04);
  const primaryDirection = getTextDirection(verse.arabic);
  const translationDirection = getTextDirection(verse.english);

  for (const fitFactor of fitFactors) {
    const effectiveScale = style.fontScale * fitFactor;
    const gap = 3.2 * u * effectiveScale;
    const arabicGap = 6.4 * u * effectiveScale;
    const referenceGap = 2.4 * u * effectiveScale;
    const creditSubGap = 0.8 * u * effectiveScale;

    const arabicFont: FontSpec = {
      sizePx: 5.6 * u * effectiveScale,
      lineHeight: primaryDirection === 'rtl' ? 2.0 : 1.5,
      family: primaryDirection === 'rtl' ? LAYOUT_FONTS.arabicFamily : LAYOUT_FONTS.englishFamily,
    };
    const englishFont: FontSpec = {
      sizePx: clampValue(arabicFont.sizePx * 0.42, 1.9 * u, 2.9 * u),
      lineHeight: translationDirection === 'rtl' ? 1.9 : 1.5,
      family:
        translationDirection === 'rtl' ? LAYOUT_FONTS.arabicFamily : LAYOUT_FONTS.englishFamily,
    };
    const refFont: FontSpec = {
      sizePx: 1.7 * u * effectiveScale,
      lineHeight: 1.4,
      family: LAYOUT_FONTS.englishFamily,
    };
    const creditFont: FontSpec = {
      sizePx: 1.6 * u * effectiveScale,
      lineHeight: 1.35,
      family: LAYOUT_FONTS.englishFamily,
    };

    const arabicWrapped = arabicText
      ? wrapAndBalanceText(arabicText, maxWidth, arabicFont, measureWidth)
      : null;
    const englishWrapped = wrapAndBalanceText(verse.english, maxWidth, englishFont, measureWidth);
    const refWrapped = refText
      ? wrapAndBalanceText(refText, maxWidth, refFont, measureWidth)
      : null;
    const creditWrapped = creditText
      ? wrapAndBalanceText(creditText, maxWidth, creditFont, measureWidth)
      : null;

    const blockHeights = {
      arabic: arabicWrapped
        ? arabicWrapped.lines.length * arabicFont.sizePx * arabicFont.lineHeight
        : 0,
      english: englishWrapped.lines.length * englishFont.sizePx * englishFont.lineHeight,
      reference: refWrapped ? refWrapped.lines.length * refFont.sizePx * refFont.lineHeight : 0,
      credit: creditWrapped
        ? creditWrapped.lines.length * creditFont.sizePx * creditFont.lineHeight
        : 0,
    };

    let totalHeight = 0;
    if (arabicWrapped && arabicWrapped.lines.length > 0) {
      totalHeight += blockHeights.arabic + arabicGap;
    }
    totalHeight += blockHeights.english;
    if (refWrapped && refWrapped.lines.length > 0) {
      totalHeight += referenceGap + blockHeights.reference;
    }
    if (creditWrapped && creditWrapped.lines.length > 0) {
      totalHeight +=
        (refWrapped && refWrapped.lines.length > 0 ? creditSubGap : gap) + blockHeights.credit;
    }

    const totalWidth = Math.max(
      arabicWrapped?.blockWidth ?? 0,
      englishWrapped.blockWidth,
      refWrapped?.blockWidth ?? 0,
      creditWrapped?.blockWidth ?? 0,
    );

    if (totalWidth <= maxWidth + 0.5 && totalHeight <= maxHeight + 0.5) {
      const desiredCenterX = clampValue(
        textAnchor.x * width,
        safeBounds.left + totalWidth / 2,
        safeBounds.left + safeBounds.width - totalWidth / 2,
      );
      const desiredCenterY = clampValue(
        textAnchor.y * height,
        safeBounds.top + totalHeight / 2,
        safeBounds.top + safeBounds.height - totalHeight / 2,
      );
      const desiredTop = desiredCenterY - totalHeight / 2;
      const topY = clampValue(
        desiredTop,
        safeBounds.top,
        safeBounds.top + safeBounds.height - totalHeight,
      );
      let cursorY = topY;

      const buildBlock = (
        wrapped: { lines: { text: string; width: number }[]; blockWidth: number },
        font: FontSpec,
        color: string,
        direction: 'rtl' | 'ltr',
        blockH: number,
      ): LayoutBlock => {
        const lineStep = font.sizePx * font.lineHeight;
        const blockTop = cursorY;
        const lines: LayoutLine[] = wrapped.lines.map((line, idx) => ({
          text: line.text,
          width: line.width,
          x: desiredCenterX,
          y: blockTop + idx * lineStep + lineStep / 2,
        }));
        cursorY += blockH;
        return {
          lines,
          font,
          color,
          direction,
          top: blockTop,
          height: blockH,
          width: wrapped.blockWidth,
        };
      };

      const arabicBlock =
        arabicWrapped && arabicWrapped.lines.length > 0
          ? buildBlock(
              arabicWrapped,
              arabicFont,
              style.arabicColor,
              primaryDirection,
              blockHeights.arabic,
            )
          : null;
      const dividerY = arabicBlock ? arabicBlock.top + arabicBlock.height + arabicGap / 2 : null;
      if (arabicBlock) cursorY += arabicGap;

      const englishBlock = buildBlock(
        englishWrapped,
        englishFont,
        style.englishColor,
        translationDirection,
        blockHeights.english,
      );

      let refBlock: LayoutBlock | null = null;
      if (refWrapped && refWrapped.lines.length > 0) {
        cursorY += referenceGap;
        refBlock = buildBlock(
          refWrapped,
          refFont,
          style.referenceColor,
          'ltr',
          blockHeights.reference,
        );
      }

      let creditBlock: LayoutBlock | null = null;
      if (creditWrapped && creditWrapped.lines.length > 0) {
        cursorY += refBlock ? creditSubGap : gap;
        creditBlock = buildBlock(
          creditWrapped,
          creditFont,
          style.referenceColor,
          'ltr',
          blockHeights.credit,
        );
      }

      const left = desiredCenterX - totalWidth / 2;
      return {
        width,
        height,
        u,
        fitFactor,
        effectiveScale,
        maxWidth,
        maxHeight,
        safeBounds,
        blockBounds: {
          left,
          top: topY,
          right: left + totalWidth,
          bottom: topY + totalHeight,
          width: totalWidth,
          height: totalHeight,
          centerX: desiredCenterX,
          centerY: desiredCenterY,
        },
        arabic: arabicBlock,
        dividerY,
        english: englishBlock,
        reference: refBlock,
        credit: creditBlock,
      };
    }
  }

  throw new NoFitError(
    `Text does not fit within ${Math.round(maxWidth)}x${Math.round(maxHeight)} safe box at min fit factor ${minFitFactor}`,
  );
}
