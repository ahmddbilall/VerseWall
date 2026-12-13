import {
  checkTextStyleContrast,
  parseHexColor,
  relativeLuminance,
  type ContrastCheckResult,
  type RgbColor,
} from './contrast';
import {
  computeCoverCrop,
  computeVerseLayout,
  formatCanvasFont,
  type ComputedLayout,
  type CoverCropRect,
  type LayoutBlock,
  type LayoutVerseInput,
} from './layout';
export { computeCoverCrop, type CoverCropRect };
import type { TextStyle } from './types';

export interface RenderBackgroundInput {
  bitmap: ImageBitmap | OffscreenCanvas | HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  focalX: number; // 0..1
  focalY: number; // 0..1
  zoom: number;
}

export interface RenderWallpaperInput {
  width: number;
  height: number;
  background: RenderBackgroundInput;
  verse: LayoutVerseInput;
  style: TextStyle;
}

export interface RenderWallpaperResult {
  pngBytes: Uint8Array;
  layout: ComputedLayout;
  avgRegionColor: RgbColor;
  contrast: ContrastCheckResult;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function drawCroppedBackground(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  targetWidth: number,
  targetHeight: number,
  bg: RenderBackgroundInput,
): void {
  const crop = computeCoverCrop(
    bg.width,
    bg.height,
    targetWidth,
    targetHeight,
    bg.focalX,
    bg.focalY,
    bg.zoom,
  );

  // Step down in halves when downscaling heavily (< 0.5x) to avoid aliasing artifacts.
  let source: CanvasImageSource = bg.bitmap;
  let sx = crop.sx;
  let sy = crop.sy;
  let sw = crop.sw;
  let sh = crop.sh;

  while (sw > targetWidth * 2 && sh > targetHeight * 2) {
    const stepW = Math.max(targetWidth, Math.round(sw / 2));
    const stepH = Math.max(targetHeight, Math.round(sh / 2));
    const stepCanvas = new OffscreenCanvas(stepW, stepH);
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(source, sx, sy, sw, sh, 0, 0, stepW, stepH);
    source = stepCanvas;
    sx = 0;
    sy = 0;
    sw = stepW;
    sh = stepH;
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  ctx.restore();
}

function sampleRegionAverageColor(
  sourceCanvas: OffscreenCanvas | HTMLCanvasElement,
  bounds: ComputedLayout['blockBounds'],
): RgbColor {
  const sx = Math.max(0, Math.floor(bounds.left));
  const sy = Math.max(0, Math.floor(bounds.top));
  const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.ceil(bounds.width)));
  const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.ceil(bounds.height)));

  const sampleCanvas = new OffscreenCanvas(16, 16);
  const sampleCtx = sampleCanvas.getContext('2d');
  if (!sampleCtx) return { r: 0, g: 0, b: 0 };
  sampleCtx.imageSmoothingEnabled = true;
  sampleCtx.imageSmoothingQuality = 'medium';
  sampleCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, 16, 16);
  const data = sampleCtx.getImageData(0, 0, 16, 16).data;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const pixels = 16 * 16;
  for (let i = 0; i < data.length; i += 4) {
    rSum += data[i] ?? 0;
    gSum += data[i + 1] ?? 0;
    bSum += data[i + 2] ?? 0;
  }
  return {
    r: Math.round(rSum / pixels),
    g: Math.round(gSum / pixels),
    b: Math.round(bSum / pixels),
  };
}

function drawBackdrop(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  layout: ComputedLayout,
  backdropStrength: number,
  textColor: string,
): void {
  const strength = clamp(backdropStrength, 0, 0.8);
  const color =
    relativeLuminance(parseHexColor(textColor) ?? { r: 255, g: 255, b: 255 }) > 0.5
      ? { r: 10, g: 16, b: 32 }
      : { r: 246, g: 243, b: 234 };
  const rgba = (alpha: number): string =>
    `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(4)})`;

  ctx.save();
  ctx.fillStyle = rgba(0.08);
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.restore();

  if (strength <= 0) return;

  const { centerX, centerY, width: bw, height: bh } = layout.blockBounds;
  const rx = bw / 2 + layout.u * 12;
  const ry = bh / 2 + layout.u * 12;

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, rgba(strength));
  grad.addColorStop(0.3, rgba(strength * 0.85));
  grad.addColorStop(0.6, rgba(strength * 0.45));
  grad.addColorStop(0.82, rgba(strength * 0.14));
  grad.addColorStop(1, rgba(0));
  ctx.fillStyle = grad;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawTextBlock(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  block: LayoutBlock,
  u: number,
  applyShadow: boolean,
): void {
  ctx.save();
  ctx.font = formatCanvasFont(block.font);
  ctx.fillStyle = block.color;
  ctx.direction = block.direction;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const color = parseHexColor(block.color);
  if (applyShadow && color && relativeLuminance(color) > 0.5) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 0.6 * u;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0.15 * u;
  }

  for (const line of block.lines) {
    ctx.fillText(line.text, line.x, line.y);
  }
  ctx.restore();
}

function drawKhatamDivider(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  layout: ComputedLayout,
): void {
  if (layout.dividerY === null || !layout.arabic) return;

  const u = layout.u;
  const centerX = layout.width / 2;
  const y = layout.dividerY;
  const color = parseHexColor(layout.arabic.color) ?? { r: 255, g: 255, b: 255 };
  const colorString = (alpha: number): string =>
    `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha.toFixed(2)})`;
  const halfStar = 1.5 * u;
  const gap = 1.6 * u;
  const lineLength = 14 * u;

  ctx.save();
  ctx.lineWidth = Math.max(1, 0.1 * u);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = colorString(0.55);
  ctx.beginPath();
  ctx.moveTo(centerX - halfStar - gap - lineLength, y);
  ctx.lineTo(centerX - halfStar - gap, y);
  ctx.moveTo(centerX + halfStar + gap, y);
  ctx.lineTo(centerX + halfStar + gap + lineLength, y);
  ctx.stroke();

  ctx.translate(centerX, y);
  ctx.strokeStyle = colorString(0.85);
  ctx.beginPath();
  ctx.rect(-halfStar, -halfStar, halfStar * 2, halfStar * 2);
  ctx.rotate(Math.PI / 4);
  ctx.rect(-halfStar, -halfStar, halfStar * 2, halfStar * 2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a complete wallpaper onto the given 2D canvas context and returns layout + contrast info.
 * Shared between the live settings preview and the offscreen PNG wallpaper generator.
 */
export function drawWallpaperToCanvas(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  input: RenderWallpaperInput,
): { layout: ComputedLayout; avgRegionColor: RgbColor; contrast: ContrastCheckResult } {
  const { width, height, background, verse, style } = input;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d') as
    OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) {
    throw new Error('Failed to acquire 2D rendering context');
  }

  drawCroppedBackground(ctx, width, height, background);

  const layout = computeVerseLayout({
    width,
    height,
    verse,
    style,
    measureWidth: (text, font) => {
      ctx.save();
      ctx.font = formatCanvasFont(font);
      const measured = ctx.measureText(text).width;
      ctx.restore();
      return measured;
    },
    textAnchor: { x: background.focalX, y: background.focalY },
  });

  const avgRegionColor = sampleRegionAverageColor(canvas, layout.blockBounds);
  const contrast = checkTextStyleContrast(avgRegionColor, {
    ...style,
    arabicColor: layout.arabic?.color ?? style.englishColor,
    hasArabic: layout.arabic !== null,
  });

  drawBackdrop(ctx, layout, style.backdropStrength, layout.arabic?.color ?? layout.english.color);

  if (layout.arabic) {
    drawTextBlock(ctx, layout.arabic, layout.u, false);
    drawKhatamDivider(ctx, layout);
  }
  drawTextBlock(ctx, layout.english, layout.u, true);
  if (layout.reference) {
    drawTextBlock(ctx, layout.reference, layout.u, true);
  }
  if (layout.credit) {
    drawTextBlock(ctx, layout.credit, layout.u, true);
  }

  return { layout, avgRegionColor, contrast };
}

/**
 * Shared wallpaper rendering entrypoint (section 7).
 * Composites the wallpaper on an OffscreenCanvas and encodes lossless PNG bytes.
 */
export async function renderWallpaper(input: RenderWallpaperInput): Promise<RenderWallpaperResult> {
  const canvas = new OffscreenCanvas(input.width, input.height);
  const { layout, avgRegionColor, contrast } = drawWallpaperToCanvas(canvas, input);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  return {
    pngBytes,
    layout,
    avgRegionColor,
    contrast,
  };
}
