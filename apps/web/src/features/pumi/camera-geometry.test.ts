/** Purpose: Verify receipt camera guide rectangle geometry and main rear camera selection heuristics. */
import { describe, expect, test } from 'vitest';
import { guideRect, pickMainBackCamera } from './camera-geometry';

describe(
  'camera-geometry',
  /** Groups camera framing and lens selection tests. @returns Nothing. */ () => {
    test(
      'prefers lowest camera2 back index',
      /** Verifies Android camera2 rear camera index 0 takes precedence over telephoto lenses. @returns Nothing. */ () => {
        expect(
          pickMainBackCamera([
            { deviceId: 'tele', label: 'camera2 2, facing back' },
            { deviceId: 'main', label: 'camera2 0, facing back' },
            { deviceId: 'front', label: 'camera2 1, facing front' },
          ]),
        ).toBe('main');
      },
    );

    test(
      'falls back to widest back camera',
      /** Verifies highest maxWidth is selected when camera2 index labels are unavailable. @returns Nothing. */ () => {
        expect(
          pickMainBackCamera([
            { deviceId: 'a', label: 'Back Camera', maxWidth: 1920 },
            { deviceId: 'b', label: 'Back Ultra Wide Camera', maxWidth: 4032 },
          ]),
        ).toBe('b');
      },
    );

    test(
      'no back camera returns null',
      /** Verifies front-only device lists return null instead of switching cameras. @returns Nothing. */ () => {
        expect(
          pickMainBackCamera([
            { deviceId: 'f', label: 'Front', facing: ['user'] },
          ]),
        ).toBeNull();
      },
    );

    test(
      'guide is a centred 3:4 portrait rect at 82% of the short side',
      /** Verifies portrait and landscape viewports produce a centred 3:4 framing box bounded by 82% of viewport dimensions. @returns Nothing. */ () => {
        const mobile = guideRect({ width: 390, height: 844 });
        expect(mobile.x).toBeCloseTo(35.1, 2);
        expect(mobile.y).toBeCloseTo(208.8, 2);
        expect(mobile.width).toBeCloseTo(319.8, 2);
        expect(mobile.height).toBeCloseTo(426.4, 2);

        const desktop = guideRect({ width: 1440, height: 900 });
        expect(desktop.x).toBeCloseTo(443.25, 2);
        expect(desktop.y).toBeCloseTo(81, 2);
        expect(desktop.width).toBeCloseTo(553.5, 2);
        expect(desktop.height).toBeCloseTo(738, 2);
      },
    );
  },
);
