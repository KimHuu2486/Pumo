/** Purpose: Compute safe-area clamped floating Pumi launcher coordinates, edge snapping, dismiss hit-testing and tap threshold. */
import {
  DEFAULT_PUMI_LAUNCHER,
  type PumiLauncherPreference,
} from '../../app/platform/ui-preferences';

export const LAUNCHER_SIZE = 56;
export const DISMISS_ZONE_RADIUS = 64;
export const DISMISS_ZONE_BOTTOM_OFFSET = 96;
const DESKTOP_MARGIN = 24;
const MOBILE_MARGIN = 16;
const MOBILE_NAV_HEIGHT = 72;
const CONTENT_GAP = 16;
const TOP_MARGIN = 16;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface SafeAreaInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Compute the horizontal edge margin for the current viewport width.
 * @param width Viewport width in CSS pixels.
 * @returns Edge margin in pixels.
 */
function edgeMargin(width: number): number {
  return width > 900 ? DESKTOP_MARGIN : MOBILE_MARGIN;
}

/** Height kept free under the docked button: the phone bottom navigation plus a 16px gap, or the 24px desktop margin.
 * @param width Viewport width in CSS pixels.
 * @returns Reserved pixels below the button.
 */
export function launcherBottomReserved(width: number): number {
  return width > 900 ? DESKTOP_MARGIN : MOBILE_NAV_HEIGHT + MOBILE_MARGIN;
}

/** Bottom padding a page needs so its last row can scroll above the docked button with a 16px gap.
 * @param width Viewport width in CSS pixels.
 * @returns Distance from the screen bottom to the button top, plus 16px.
 */
export function launcherClearance(width: number): number {
  return launcherBottomReserved(width) + LAUNCHER_SIZE + CONTENT_GAP;
}

/** Check whether the user has docked the button somewhere other than the default bottom-right corner.
 * @param pref Persisted launcher preference.
 * @returns True after a move to the left edge or to another height.
 */
export function isMovedFromDefault(pref: PumiLauncherPreference): boolean {
  return (
    pref.side !== DEFAULT_PUMI_LAUNCHER.side ||
    pref.y !== DEFAULT_PUMI_LAUNCHER.y
  );
}

/** Clamp a numeric value inclusively between min and max.
 * @param value Input number.
 * @param min Lower bound.
 * @param max Upper bound.
 * @returns Clamped value.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Compute the clamped top-left viewport coordinates for the 56px floating Pumi launcher.
 * @param pref Persisted launcher preference.
 * @param viewport Current visual viewport dimensions.
 * @param insets Safe-area insets on each edge.
 * @param bottomReserved Reserved height at bottom (bottom nav + 16px on mobile, 24px on desktop).
 * @returns Top-left CSS pixel coordinates inside the visible viewport.
 */
export function launcherPosition(
  pref: PumiLauncherPreference,
  viewport: ViewportSize,
  insets: SafeAreaInsets,
  bottomReserved: number,
): { x: number; y: number } {
  const margin = edgeMargin(viewport.width);
  const maxAllowedX = Math.max(0, viewport.width - LAUNCHER_SIZE);
  const minX = clamp(insets.left + margin, 0, maxAllowedX);
  const maxX = clamp(
    viewport.width - insets.right - margin - LAUNCHER_SIZE,
    minX,
    maxAllowedX,
  );
  const x = pref.side === 'left' ? minX : maxX;

  const maxAllowedY = Math.max(0, viewport.height - LAUNCHER_SIZE);
  const minY = clamp(insets.top + TOP_MARGIN, 0, maxAllowedY);
  const maxY = clamp(
    viewport.height - insets.bottom - bottomReserved - LAUNCHER_SIZE,
    minY,
    maxAllowedY,
  );
  const ratio = Number.isFinite(pref.y) ? clamp(pref.y, 0, 1) : 1;
  const y = Math.round(minY + ratio * (maxY - minY));

  return {
    x: Math.round(clamp(x, 0, maxAllowedX)),
    y: Math.round(clamp(y, 0, maxAllowedY)),
  };
}

/** Snap an arbitrary drop point to the nearer horizontal screen edge and normalized vertical ratio.
 * @param point Pointer/center coordinates in viewport pixels.
 * @param viewport Current viewport dimensions.
 * @param insets Safe-area insets.
 * @param bottomReserved Reserved height at bottom.
 * @returns Snapped side and vertical ratio in [0, 1].
 */
export function snapFromDrop(
  point: { x: number; y: number },
  viewport: ViewportSize,
  insets: SafeAreaInsets,
  bottomReserved: number,
): { side: 'left' | 'right'; y: number } {
  const side: 'left' | 'right' =
    point.x < viewport.width / 2 ? 'left' : 'right';
  const maxAllowedY = Math.max(0, viewport.height - LAUNCHER_SIZE);
  const minY = clamp(insets.top + TOP_MARGIN, 0, maxAllowedY);
  const maxY = clamp(
    viewport.height - insets.bottom - bottomReserved - LAUNCHER_SIZE,
    minY,
    maxAllowedY,
  );
  const topY = point.y - LAUNCHER_SIZE / 2;
  const y = maxY > minY ? clamp((topY - minY) / (maxY - minY), 0, 1) : 1;
  return { side, y };
}

/** Check whether a drop point lies inside the circular bottom-center dismiss zone (radius 64px, 96px from bottom).
 * @param point Pointer coordinates in viewport pixels.
 * @param viewport Current viewport dimensions.
 * @returns True when inside the dismiss circle.
 */
export function isInDismissZone(
  point: { x: number; y: number },
  viewport: ViewportSize,
): boolean {
  const cx = viewport.width / 2;
  const cy = viewport.height - DISMISS_ZONE_BOTTOM_OFFSET;
  return Math.hypot(point.x - cx, point.y - cy) <= DISMISS_ZONE_RADIUS;
}

/** Determine whether pointer travel distance qualifies as a click/tap (< 6px).
 * @param dx Horizontal delta in pixels.
 * @param dy Vertical delta in pixels.
 * @returns True when movement is below the 6px drag threshold.
 */
export function isTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < 6;
}
