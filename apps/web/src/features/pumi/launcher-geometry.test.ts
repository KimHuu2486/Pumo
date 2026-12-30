/** Purpose: Verify floating Pumi launcher viewport clamping, edge snapping, dismiss zone and tap threshold geometry. */
import { describe, expect, test } from 'vitest';
import {
  isInDismissZone,
  isTap,
  isMovedFromDefault,
  LAUNCHER_SIZE,
  launcherBottomReserved,
  launcherClearance,
  launcherPosition,
  snapFromDrop,
} from './launcher-geometry';

const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

describe(
  'launcher-geometry',
  /** Groups floating Pumi launcher geometry calculations. @returns Nothing. */ () => {
    test(
      'places default launcher 24px from right and bottom on 1440x900 desktop',
      /** Verifies desktop default bottom-right placement. @returns Nothing. */ () => {
        const pos = launcherPosition(
          { visible: true, side: 'right', y: 1 },
          { width: 1440, height: 900 },
          ZERO_INSETS,
          24,
        );
        expect(pos.x).toBe(1440 - 24 - LAUNCHER_SIZE);
        expect(pos.y).toBe(900 - 24 - LAUNCHER_SIZE);
      },
    );

    test(
      'keeps mobile launcher above the bottom navigation bar',
      /** Verifies mobile safe bottom clearance with bottomReserved = 88. @returns Nothing. */ () => {
        const pos = launcherPosition(
          { visible: true, side: 'right', y: 1 },
          { width: 390, height: 844 },
          ZERO_INSETS,
          72 + 16,
        );
        expect(pos.y + LAUNCHER_SIZE).toBeLessThanOrEqual(844 - 88);
        expect(pos.x + LAUNCHER_SIZE).toBeLessThanOrEqual(390);
      },
    );

    test(
      'snaps drop points to the nearer horizontal edge',
      /** Verifies x=100 snaps left and x=300 on 390px viewport snaps right. @returns Nothing. */ () => {
        const leftSnap = snapFromDrop(
          { x: 100, y: 400 },
          { width: 390, height: 844 },
          ZERO_INSETS,
          88,
        );
        expect(leftSnap.side).toBe('left');
        const rightSnap = snapFromDrop(
          { x: 300, y: 400 },
          { width: 390, height: 844 },
          ZERO_INSETS,
          88,
        );
        expect(rightSnap.side).toBe('right');
      },
    );

    test(
      'clamps position cleanly after shrinking viewport from 1440x900 to 390x600',
      /** Verifies Review Focus 4 resize clamping invariants. @returns Nothing. */ () => {
        const dropped = snapFromDrop(
          { x: 1380, y: 840 },
          { width: 1440, height: 900 },
          ZERO_INSETS,
          24,
        );
        const resized = launcherPosition(
          { visible: true, ...dropped },
          { width: 390, height: 600 },
          ZERO_INSETS,
          88,
        );
        expect(resized.x).toBeGreaterThanOrEqual(0);
        expect(resized.x + LAUNCHER_SIZE).toBeLessThanOrEqual(390);
        expect(resized.y).toBeGreaterThanOrEqual(0);
        expect(resized.y + LAUNCHER_SIZE).toBeLessThanOrEqual(600);
      },
    );

    test(
      'distinguishes tap from drag at 6px threshold and detects dismiss zone',
      /** Verifies Euclidean 6px tap check and bottom-center 64px dismiss circle. @returns Nothing. */ () => {
        expect(isTap(3, 4)).toBe(true);
        expect(isTap(6, 0)).toBe(false);
        expect(
          isInDismissZone({ x: 195, y: 844 - 96 }, { width: 390, height: 844 }),
        ).toBe(true);
        expect(
          isInDismissZone({ x: 50, y: 100 }, { width: 390, height: 844 }),
        ).toBe(false);
      },
    );

    test(
      'reserves room from the screen bottom to above the button',
      /** Verifies the page padding covers the docked button plus 16px on desktop and phone widths. @returns Nothing. */ () => {
        expect(launcherBottomReserved(1440)).toBe(24);
        expect(launcherBottomReserved(390)).toBe(88);
        expect(launcherClearance(1440)).toBe(24 + LAUNCHER_SIZE + 16);
        expect(launcherClearance(900)).toBe(88 + LAUNCHER_SIZE + 16);
        const docked = launcherPosition(
          { visible: true, side: 'right', y: 1 },
          { width: 1440, height: 900 },
          ZERO_INSETS,
          launcherBottomReserved(1440),
        );
        expect(launcherClearance(1440)).toBe(900 - docked.y + 16);
      },
    );

    test(
      'treats any dock other than bottom right as moved',
      /** Verifies only the untouched default position counts as not moved. @returns Nothing. */ () => {
        expect(isMovedFromDefault({ visible: true, side: 'right', y: 1 })).toBe(
          false,
        );
        expect(isMovedFromDefault({ visible: true, side: 'left', y: 1 })).toBe(
          true,
        );
        expect(
          isMovedFromDefault({ visible: true, side: 'right', y: 0.4 }),
        ).toBe(true);
      },
    );
  },
);
