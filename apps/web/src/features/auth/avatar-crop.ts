/** Purpose: Compute clamped square crop rectangles and export quality steps for 256x256 avatar images. */

/** Largest avatar accepted by the API and the sandbox command. */
export const AVATAR_MAX_BYTES = 131_072;

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface CropView {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

/** Calculate the source square crop rectangle clamped strictly within the image bounds.
 * @param image Natural source image width and height in pixels.
 * @param view Current zoom factor (1..4) and preview pan offsets in pixels.
 * @param outSize Output square canvas side length (256px).
 * @returns Source origin (sx, sy) and side length (sSize) in source image pixels.
 */
export function cropRect(
  image: ImageDimensions,
  view: CropView,
  outSize: 256 = 256,
): { sx: number; sy: number; sSize: number } {
  const width = Math.max(1, image.width);
  const height = Math.max(1, image.height);
  const clampedZoom = Math.min(4, Math.max(1, view.zoom));
  const minSide = Math.min(width, height);
  const sSize = minSide / clampedZoom;
  const scale = sSize / Math.max(1, outSize);

  const centerX = (width - sSize) / 2;
  const centerY = (height - sSize) / 2;

  const sx = Math.max(
    0,
    Math.min(width - sSize, centerX - view.offsetX * scale),
  );
  const sy = Math.max(
    0,
    Math.min(height - sSize, centerY - view.offsetY * scale),
  );

  return { sx, sy, sSize };
}

/** Limit zoom to 1..4 and pan offsets to the range that keeps the crop square inside the image.
 * @param image Natural source image width and height in pixels.
 * @param view Requested zoom and pan offsets in output-canvas pixels.
 * @param outSize Output square canvas side length (256px).
 * @returns Reachable zoom and offsets, so dragging back from an edge has no dead zone.
 */
export function clampView(
  image: ImageDimensions,
  view: CropView,
  outSize: 256 = 256,
): CropView {
  const zoom = Math.min(4, Math.max(1, view.zoom));
  const sSize = Math.min(image.width, image.height) / zoom;
  const scale = sSize / outSize;
  const maxX = Math.max(0, (image.width - sSize) / 2 / scale);
  const maxY = Math.max(0, (image.height - sSize) / 2 / scale);
  return {
    zoom,
    offsetX: Math.max(-maxX, Math.min(maxX, view.offsetX)) || 0,
    offsetY: Math.max(-maxY, Math.min(maxY, view.offsetY)) || 0,
  };
}

/** Encode the cropped avatar as WebP (JPEG when the browser cannot encode WebP), lowering quality until it fits.
 * @param encode Canvas encoder returning a blob for a MIME type and quality.
 * @param maxBytes Largest accepted blob size.
 * @returns First blob within the limit, or null when no quality step fits.
 */
export async function encodeWithinLimit(
  encode: (type: string, quality: number) => Promise<Blob | null>,
  maxBytes: number = AVATAR_MAX_BYTES,
): Promise<Blob | null> {
  let type = 'image/webp';
  for (const quality of qualitySteps()) {
    let blob = await encode(type, quality);
    if (type === 'image/webp' && blob?.type !== 'image/webp') {
      type = 'image/jpeg';
      blob = await encode(type, quality);
    }
    if (blob && blob.size <= maxBytes) return blob;
  }
  return null;
}

/** Return the descending encoder quality ladder used to fit avatars within 128 KiB.
 * @returns Five quality factors from 0.85 down to 0.50.
 */
export function qualitySteps(): number[] {
  return [0.85, 0.75, 0.65, 0.55, 0.5];
}
