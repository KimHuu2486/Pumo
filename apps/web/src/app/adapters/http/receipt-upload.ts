/** Purpose: Reduce large camera uploads before base64 encoding, preserving retry bytes. */
const prepared = new WeakMap<Blob, Promise<Blob>>();

/** Prepare a validated upload once per original file.
 * @param file Original file retained by the preview.
 * @returns JPEG for upload or the untouched original.
 */
export function prepareReceiptUpload(file: Blob): Promise<Blob> {
  if (
    file.type !== 'image/jpeg' ||
    file.size < 256 * 1024 ||
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas !== 'function'
  ) {
    return Promise.resolve(file);
  }
  const cached = prepared.get(file);
  if (cached) return cached;
  const result = shrinkPhoto(file);
  prepared.set(file, result);
  return result;
}

/** Inspect only a bounded JPEG header before allocating a decoded bitmap.
 * @param file Original upload.
 * @returns True for large baseline or progressive photos up to 24 megapixels.
 */
async function cameraSized(file: Blob): Promise<boolean> {
  const header = new DataView(await file.slice(0, 128 * 1024).arrayBuffer());
  if (header.getUint16(0) !== 0xffd8) return false;
  for (let offset = 2; offset + 9 <= header.byteLength;) {
    const marker = header.getUint16(offset);
    const length = header.getUint16(offset + 2);
    if (marker < 0xff00 || marker === 0xffda || length < 2) return false;
    if (marker === 0xffc0 || marker === 0xffc2) {
      const h = header.getUint16(offset + 5);
      const w = header.getUint16(offset + 7);
      return (
        length >= 8 &&
        w * h <= 24000000 &&
        Math.max(w, h) > 2048 &&
        Math.min(w, h) * 2048 >= Math.max(w, h) * 960
      );
    }
    offset += length + 2;
  }
  return false;
}

/** Bound the output raster and keep at least 960 pixels across narrow receipts.
 * @param file Original camera JPEG.
 * @returns Smaller JPEG only if the browser can safely encode it.
 */
async function shrinkPhoto(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap | undefined;
  try {
    if (!(await cameraSized(file))) return file;
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    const longest = Math.max(width, height);
    if (longest <= 2048) return file;
    const scale = Math.max(1920 / longest, 960 / Math.min(width, height));
    if (scale * longest > 2048) return file;
    const canvas = new OffscreenCanvas(
      Math.round(width * scale),
      Math.round(height * scale),
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await canvas.convertToBlob({
      type: file.type,
      quality: 0.88,
    });
    return encoded.type === file.type &&
      encoded.size > 0 &&
      encoded.size < file.size
      ? encoded
      : file;
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
