/** Purpose: Verify safe receipt preview URL creation and scheme filtering. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSafeImagePreviewUrl,
  isSafeImagePreviewUrl,
} from './safe-image-url';

afterEach(
  /** Restore stubbed URL methods after each test. @returns Nothing. */ () => {
    vi.restoreAllMocks();
  },
);

describe(
  'safe-image-url',
  /** Groups unit checks for local image preview URLs. @returns Nothing. */ () => {
    it(
      'allows only listed raster image MIME types',
      /** Verifies allowlist filtering. @returns Nothing. */ () => {
        const createSpy = vi
          .spyOn(URL, 'createObjectURL')
          .mockReturnValue('blob:https://pumo.uk/receipt-1');

        const jpeg = new Blob(['img'], { type: 'image/jpeg' });
        expect(
          createSafeImagePreviewUrl(jpeg, ['image/jpeg', 'image/png']),
        ).toBe('blob:https://pumo.uk/receipt-1');
        expect(createSpy).toHaveBeenCalledTimes(1);

        const svg = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
        expect(
          createSafeImagePreviewUrl(svg, ['image/jpeg', 'image/png']),
        ).toBe('');

        const html = new Blob(['<script>alert(1)</script>'], {
          type: 'text/html',
        });
        expect(
          createSafeImagePreviewUrl(html, [
            'image/jpeg',
            'image/png',
            'image/webp',
          ]),
        ).toBe('');
        expect(createSpy).toHaveBeenCalledTimes(1);
      },
    );

    it(
      'rejects non-blob preview schemes',
      /** Verifies protocol checking. @returns Nothing. */ () => {
        expect(isSafeImagePreviewUrl('blob:https://pumo.uk/receipt-2')).toBe(
          true,
        );
        expect(isSafeImagePreviewUrl('javascript:alert(1)')).toBe(false);
        expect(
          isSafeImagePreviewUrl('data:image/svg+xml,<svg onload=alert(1)>'),
        ).toBe(false);
        expect(isSafeImagePreviewUrl('not a url')).toBe(false);
      },
    );
  },
);
