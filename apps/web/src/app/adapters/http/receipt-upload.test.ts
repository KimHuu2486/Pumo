/** Purpose: Protect receipt upload fallbacks, retry identity and raster bounds. */
import { afterEach, expect, it, vi } from 'vitest';
import { prepareReceiptUpload } from './receipt-upload';

/** Construct a padded JPEG header for the mocked browser decoder.
 * @param width Photo width.
 * @param height Photo height.
 * @returns Test JPEG.
 */
function photo(width = 4000, height = 3600): Blob {
  const data = new Uint8Array(300000);
  data.set([
    255,
    216,
    255,
    224,
    0,
    2,
    255,
    192,
    0,
    17,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
  ]);
  return new Blob([data], { type: 'image/jpeg' });
}

/** Mock the browser codecs without decoding synthetic JPEG data.
 * @returns Decoder, encoder and cleanup spies.
 */
function codecs() {
  const close = vi.fn();
  const decode = vi
    .fn()
    .mockResolvedValue({ width: 4000, height: 3600, close });
  const encode = vi
    .fn()
    .mockResolvedValue(new Blob(['small'], { type: 'image/jpeg' }));
  const drawImage = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      width: number;
      height: number;
      /** Record the raster size requested by the adapter. @param width Pixel width. @param height Pixel height. */
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      /** Obtain test drawing context. @returns Spies. */
      getContext() {
        return { drawImage };
      }
      convertToBlob = encode;
    },
  );
  return { close, decode, encode, drawImage };
}
afterEach(
  /** Restore browser globals. @returns Nothing. */ () => {
    vi.unstubAllGlobals();
  },
);

it(
  'shrinks a photo once for all retries and releases the bitmap',
  /** Checks encoding and identity. @returns Completion. */ async () => {
    const { close, decode, drawImage } = codecs();
    const file = photo();
    const output = await prepareReceiptUpload(file);
    expect(output.size).toBe(5);
    expect(await prepareReceiptUpload(file)).toBe(output);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1920, 1728);
    expect(close).toHaveBeenCalledOnce();
  },
);

it(
  'skips PNG, small, narrow, malformed and oversized images before decoding',
  /** Checks pixel budget and fallbacks. @returns Completion. */ async () => {
    const { decode } = codecs();
    for (const file of [
      photo(600, 3300),
      photo(1600, 1500),
      photo(8000, 6000),
      new Blob([photo()], { type: 'image/png' }),
      new Blob([new Uint8Array(300000)], { type: 'image/jpeg' }),
      new Blob(['small'], { type: 'image/jpeg' }),
    ]) {
      expect(await prepareReceiptUpload(file)).toBe(file);
    }
    expect(decode).not.toHaveBeenCalled();
  },
);

it(
  'keeps original bytes on unsupported codecs, larger output or failed encoding',
  /** Checks failures and resource release. @returns Completion. */ async () => {
    const { encode, close } = codecs();
    encode
      .mockResolvedValueOnce(new Blob(['png'], { type: 'image/png' }))
      .mockResolvedValueOnce(photo())
      .mockRejectedValueOnce(new Error('codec'));
    for (const file of [photo(), photo(), photo()])
      expect(await prepareReceiptUpload(file)).toBe(file);
    expect(close).toHaveBeenCalledTimes(3);
  },
);
