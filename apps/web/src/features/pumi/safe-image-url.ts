/** Purpose: Create and validate safe local blob preview URLs for receipt images. */

/** Creates a `blob:` preview URL only for explicitly allowed raster image MIME types.
 * @param source Image blob or file to preview locally.
 * @param allowedMimeTypes Allowed MIME type literals.
 * @returns Validated `blob:` URL, or an empty string when unsupported.
 */
export function createSafeImagePreviewUrl(
  source: Blob,
  allowedMimeTypes: readonly string[],
): string {
  const safeMime = allowedMimeTypes.find(
    /** Match the declared MIME type against the allowlist. @param mime Allowed MIME literal. @returns Whether it matches. */ (
      mime,
    ) => mime === source.type,
  );
  if (!safeMime) {
    return '';
  }
  const url = URL.createObjectURL(source.slice(0, source.size, safeMime));
  if (!isSafeImagePreviewUrl(url)) {
    URL.revokeObjectURL(url);
    return '';
  }
  return url;
}

/** Verifies that a preview URL uses the `blob:` protocol before binding it to an image element.
 * @param url Candidate URL string.
 * @returns True when the URL parses cleanly with protocol `blob:`.
 */
export function isSafeImagePreviewUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'blob:';
  } catch {
    return false;
  }
}
