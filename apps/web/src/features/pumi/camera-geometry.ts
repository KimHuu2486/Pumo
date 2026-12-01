/** Purpose: Compute receipt camera overlay framing geometry and choose the primary rear camera lens. */

export interface CameraDeviceCandidate {
  deviceId: string;
  label: string;
  maxWidth?: number;
  facing?: string[];
}

export interface CameraGuideRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const BACK_LABEL_RE = /\b(back|rear|sau)\b/i;
const CAMERA2_INDEX_RE = /camera2\s+(\d+)/i;

/** Determine whether a video input candidate represents a rear-facing camera.
 * @param device Video input descriptor with label and optional facing capabilities.
 * @returns True when the camera label or capabilities indicate a rear-facing lens.
 */
export function isBackCameraDevice(device: CameraDeviceCandidate): boolean {
  if (
    device.facing?.some(
      /** Checks whether a facing mode entry is environment. @param mode Facing mode string. @returns True for environment. */ (
        mode,
      ) => mode.toLowerCase() === 'environment',
    )
  ) {
    return true;
  }
  return BACK_LABEL_RE.test(device.label);
}

/** Extract the numeric Android camera2 index from a device label when available.
 * @param label Media device label reported by the browser.
 * @returns Non-negative numeric camera2 index, or null if absent.
 */
function parseCamera2Index(label: string): number | null {
  const match = CAMERA2_INDEX_RE.exec(label);
  if (!match) {
    return null;
  }
  const value = Number.parseInt(match[1] ?? '', 10);
  return Number.isFinite(value) ? value : null;
}

/** Filter a video input device list down to rear-facing cameras in stable priority order.
 * @param devices Candidate video input descriptors.
 * @returns Ordered list of rear-facing camera candidates with primary lens first.
 */
export function orderBackCameras(
  devices: readonly CameraDeviceCandidate[],
): CameraDeviceCandidate[] {
  const back = devices.filter(isBackCameraDevice);
  return [...back].sort(
    /** Orders rear cameras by lowest camera2 index first, then highest maxWidth. @param a First candidate. @param b Second candidate. @returns Comparator sign. */ (
      a,
      b,
    ) => {
      const idxA = parseCamera2Index(a.label);
      const idxB = parseCamera2Index(b.label);
      if (idxA !== null && idxB !== null && idxA !== idxB) {
        return idxA - idxB;
      }
      if (idxA !== null && idxB === null) {
        return -1;
      }
      if (idxA === null && idxB !== null) {
        return 1;
      }
      const widthA = a.maxWidth ?? 0;
      const widthB = b.maxWidth ?? 0;
      return widthB - widthA;
    },
  );
}

/** Select the primary rear camera deviceId from enumerated video inputs.
 * @param devices Candidate video input descriptors gathered after camera permission is granted.
 * @returns Preferred rear camera deviceId, or null when no rear camera is identified.
 */
export function pickMainBackCamera(
  devices: readonly CameraDeviceCandidate[],
): string | null {
  const ordered = orderBackCameras(devices);
  return ordered[0]?.deviceId ?? null;
}

/** Compute the centred 3:4 portrait receipt guide rectangle at 82% of the viewport short side.
 * @param viewport Active viewport width and height in CSS pixels.
 * @returns Guide rectangle coordinates and dimensions.
 */
export function guideRect(viewport: {
  width: number;
  height: number;
}): CameraGuideRect {
  const shortSide = Math.min(viewport.width, viewport.height);
  let width = 0.82 * shortSide;
  let height = (width * 4) / 3;
  const maxHeight = 0.82 * viewport.height;
  if (height > maxHeight) {
    height = maxHeight;
    width = (height * 3) / 4;
  }
  const x = (viewport.width - width) / 2;
  const y = (viewport.height - height) / 2;
  return { x, y, width, height };
}
