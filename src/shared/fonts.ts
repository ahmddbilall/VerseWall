import { BUNDLED_FONTS } from './fontAssets';

const loadedFamilies = new Set<string>();

/**
 * Loads raw font ArrayBuffers into the browser Document font registry via FontFace API.
 * Safe to call repeatedly; already-loaded families are skipped.
 */
export async function ensureCanvasFontsLoaded(
  fontBuffers: Record<string, ArrayBuffer | Uint8Array>,
): Promise<void> {
  const promises: Promise<void>[] = [];

  for (const descriptor of BUNDLED_FONTS) {
    if (loadedFamilies.has(descriptor.family)) continue;
    const raw = fontBuffers[descriptor.family];
    if (!raw) {
      throw new Error(`Missing font buffer for family "${descriptor.family}"`);
    }
    const copy = raw instanceof Uint8Array ? raw.slice().buffer : raw;
    const face = new FontFace(descriptor.family, copy);
    promises.push(
      face.load().then((loaded) => {
        document.fonts.add(loaded);
        loadedFamilies.add(descriptor.family);
      }),
    );
  }

  if (promises.length > 0) {
    await Promise.all(promises);
    await document.fonts.ready;
  }
}
