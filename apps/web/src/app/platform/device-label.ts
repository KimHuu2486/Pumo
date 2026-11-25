/** Purpose: Detect a concise Vietnamese browser and operating system label (including Brave and Capacitor shells) for active session listings. */
import { isNativeMobile } from './runtime';

interface NavigatorWithHints extends Navigator {
  brave?: {
    isBrave?: () => Promise<boolean>;
  };
  userAgentData?: {
    brands?: Array<{ brand: string; version: string }>;
    platform?: string;
  };
}

/** Resolves the operating system name from client hints or User-Agent text.
 * @param nav Browser navigator object.
 * @returns Human-readable OS name or empty string.
 */
function detectPlatformName(nav: NavigatorWithHints): string {
  const ua = nav.userAgent || '';
  const hinted = (nav.userAgentData?.platform || '').trim();
  if (isNativeMobile) {
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    return hinted || 'Di động';
  }
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (hinted && hinted.toLowerCase() !== 'unknown') {
    return hinted === 'macOS' || hinted === 'Mac OS X' ? 'macOS' : hinted;
  }
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return '';
}

/** Resolves the browser family name synchronously from User-Agent and client hints.
 * @param nav Browser navigator object.
 * @returns Human-readable browser name or empty string.
 */
function detectBrowserNameSync(nav: NavigatorWithHints): string {
  if (isNativeMobile) {
    return 'Ứng dụng Pumo';
  }
  const brands =
    nav.userAgentData?.brands
      ?.map(
        /** Reads brand name. @param item Brand entry. @returns Brand string. */ (
          item,
        ) => item.brand,
      )
      .join(' ') || '';
  const ua = nav.userAgent || '';
  if (/Brave/i.test(brands) || /Brave/i.test(ua)) return 'Brave';
  if (/Microsoft Edge/i.test(brands) || /Edg\/|EdgiOS\/|EdgA\//i.test(ua)) {
    return 'Edge';
  }
  if (/Opera/i.test(brands) || /OPR\//i.test(ua)) return 'Opera';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'Firefox';
  if (
    /CriOS\//i.test(ua) ||
    /Google Chrome/i.test(brands) ||
    /Chrome\//i.test(ua)
  ) {
    return 'Chrome';
  }
  if (/Safari\//i.test(ua)) return 'Safari';
  return '';
}

/** Formats a browser and platform pair into a concise Vietnamese device label.
 * @param browser Detected browser or shell name.
 * @param platform Detected platform name.
 * @returns Formatted Vietnamese device label.
 */
function formatLabel(browser: string, platform: string): string {
  if (isNativeMobile) {
    return platform ? `Ứng dụng Pumo (${platform})` : 'Ứng dụng Pumo';
  }
  if (browser && platform) {
    return `${browser} trên ${platform}`;
  }
  if (browser) return browser;
  if (platform) return `Thiết bị ${platform}`;
  return 'Trình duyệt Web';
}

/** Synchronously detects a Vietnamese device label for local sandbox sessions.
 * @returns Concise device label string.
 */
export function detectDeviceLabelSync(): string {
  if (typeof navigator === 'undefined') {
    return 'Trình duyệt Web';
  }
  const nav = navigator as NavigatorWithHints;
  return formatLabel(detectBrowserNameSync(nav), detectPlatformName(nav));
}

/** Asynchronously detects a Vietnamese device label, including Brave's async `navigator.brave.isBrave()` API.
 * @returns Promise resolving to a concise device label string.
 */
export async function detectDeviceLabel(): Promise<string> {
  if (typeof navigator === 'undefined') {
    return 'Trình duyệt Web';
  }
  const nav = navigator as NavigatorWithHints;
  const platform = detectPlatformName(nav);
  let browser = detectBrowserNameSync(nav);
  if (!isNativeMobile && typeof nav.brave?.isBrave === 'function') {
    try {
      if (await nav.brave.isBrave()) {
        browser = 'Brave';
      }
    } catch {
      // Ignore Brave detection restriction.
    }
  }
  return formatLabel(browser, platform);
}
