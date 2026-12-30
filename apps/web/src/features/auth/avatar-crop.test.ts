/** Purpose: Verify pure avatar crop square geometry, zoom scaling, boundary clamping and compression quality ladder. */
import { describe, expect, test } from 'vitest';
import {
  clampView,
  cropRect,
  encodeWithinLimit,
  qualitySteps,
} from './avatar-crop';

describe(
  'avatar-crop',
  /** Groups avatar crop geometry tests. @returns Nothing. */ () => {
    test(
      'centers a 1200x800 image at zoom 1 with zero offset',
      /** Verifies default centered square crop on a landscape image. @returns Nothing. */ () => {
        expect(
          cropRect(
            { width: 1200, height: 800 },
            { zoom: 1, offsetX: 0, offsetY: 0 },
            256,
          ),
        ).toEqual({
          sx: 200,
          sy: 0,
          sSize: 800,
        });
      },
    );

    test(
      'halves crop size and keeps center at zoom 2',
      /** Verifies zoom 2 crops a centered 400x400 region on a 1200x800 image. @returns Nothing. */ () => {
        expect(
          cropRect(
            { width: 1200, height: 800 },
            { zoom: 2, offsetX: 0, offsetY: 0 },
            256,
          ),
        ).toEqual({
          sx: 400,
          sy: 200,
          sSize: 400,
        });
      },
    );

    test(
      'clamps extreme offsets strictly inside image bounds',
      /** Verifies dragged offsets never push the crop region outside the image edges. @returns Nothing. */ () => {
        const high = cropRect(
          { width: 1200, height: 800 },
          { zoom: 2, offsetX: 9999, offsetY: 9999 },
          256,
        );
        expect(high.sx).toBe(0);
        expect(high.sy).toBe(0);
        expect(high.sx + high.sSize).toBeLessThanOrEqual(1200);
        expect(high.sy + high.sSize).toBeLessThanOrEqual(800);

        const low = cropRect(
          { width: 1200, height: 800 },
          { zoom: 2, offsetX: -9999, offsetY: -9999 },
          256,
        );
        expect(low.sx).toBe(800);
        expect(low.sy).toBe(400);
        expect(low.sx + low.sSize).toBe(1200);
        expect(low.sy + low.sSize).toBe(800);
      },
    );

    test(
      'returns descending compression quality ladder down to 0.5',
      /** Verifies qualitySteps returns the exact five compression steps from spec 8.1. @returns Nothing. */ () => {
        expect(qualitySteps()).toEqual([0.85, 0.75, 0.65, 0.55, 0.5]);
      },
    );

    test(
      'clamps stored offsets so dragging back responds immediately',
      /** Verifies clampView limits offsets and zoom to the reachable range. @returns Nothing. */ () => {
        expect(
          clampView(
            { width: 1200, height: 800 },
            { zoom: 9, offsetX: 9999, offsetY: -9999 },
            256,
          ),
        ).toEqual({ zoom: 4, offsetX: 640, offsetY: -384 });
        expect(
          clampView(
            { width: 800, height: 800 },
            { zoom: 1, offsetX: 40, offsetY: 40 },
            256,
          ),
        ).toEqual({ zoom: 1, offsetX: 0, offsetY: 0 });
      },
    );

    test(
      'stops at the first quality step that fits the byte limit',
      /** Verifies encodeWithinLimit walks the quality ladder and returns the first small enough WebP. @returns Promise settling after assertions. */ async () => {
        const calls: Array<[string, number]> = [];
        const result = await encodeWithinLimit(
          /** Fake encoder shrinking with quality. @param type MIME type. @param quality Encoder quality. @returns Fake blob. */ async (
            type,
            quality,
          ) => {
            calls.push([type, quality]);
            return new Blob([new Uint8Array(quality > 0.7 ? 200 : 100)], {
              type,
            });
          },
          150,
        );
        expect(result?.type).toBe('image/webp');
        expect(result?.size).toBe(100);
        expect(
          calls.map(
            /** Read quality. @param call Encoder call. @returns Quality. */ (
              call,
            ) => call[1],
          ),
        ).toEqual([0.85, 0.75, 0.65]);
      },
    );

    test(
      'falls back to JPEG when the browser cannot encode WebP',
      /** Verifies a non-WebP result from the WebP encoder switches the output to JPEG. @returns Promise settling after assertions. */ async () => {
        const result = await encodeWithinLimit(
          /** Fake Safari-like encoder returning PNG for WebP requests. @param type MIME type. @returns Fake blob. */ async (
            type,
          ) =>
            new Blob([new Uint8Array(10)], {
              type: type === 'image/webp' ? 'image/png' : type,
            }),
          150,
        );
        expect(result?.type).toBe('image/jpeg');
      },
    );

    test(
      'returns null when even the lowest quality is too large',
      /** Verifies an oversized image ends with a null result instead of looping. @returns Promise settling after assertions. */ async () => {
        let calls = 0;
        const result = await encodeWithinLimit(
          /** Fake encoder that never fits. @param type MIME type. @returns Oversized blob. */ async (
            type,
          ) => {
            calls += 1;
            return new Blob([new Uint8Array(500)], { type });
          },
          150,
        );
        expect(result).toBeNull();
        expect(calls).toBe(5);
      },
    );
  },
);
