/** Purpose: Provide progressive-enhancement PWA installation using navigator.install() with beforeinstallprompt fallback. */
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { isNativeMobile, isStandalonePwa } from '../app/platform/runtime';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NavigatorWithInstall extends Navigator {
  install?: () => Promise<void>;
}

let cachedInstallPrompt: BeforeInstallPromptEvent | undefined;
const promptSubscribers = new Set<() => void>();

if (typeof window !== 'undefined' && !isNativeMobile) {
  window.addEventListener(
    'beforeinstallprompt',
    /** Handles the registered event. @param event Event dispatched by the current control. @returns No value. */ (
      event,
    ) => {
      event.preventDefault();
      cachedInstallPrompt = event as BeforeInstallPromptEvent;
      for (const notify of promptSubscribers) {
        notify();
      }
    },
  );
}

interface InstallAppButtonProps {
  className?: string;
  onAfterTrigger?: () => void;
}

/** Renders an install button only when Web Install API or beforeinstallprompt is available.
 * @returns Result of type `JSX.Element | null`.
 */
export function InstallAppButton({
  className = 'popover-action-item',
  onAfterTrigger,
}: InstallAppButtonProps): JSX.Element | null {
  const supportsWebInstall =
    typeof navigator !== 'undefined' &&
    typeof (navigator as NavigatorWithInstall).install === 'function';

  const [hasDeferredPrompt, setHasDeferredPrompt] = useState(
    /** Runs the callback for the current operation. @returns Whether the condition holds. */ () =>
      Boolean(cachedInstallPrompt),
  );
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState(
    /** Runs the callback for the current operation. @returns Whether the condition holds. */ () =>
      isStandalonePwa(),
  );
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (isNativeMobile) {
        return;
      }
      /** Handles sync for the current view.
       * @returns No value.
       */
      const sync = () => setHasDeferredPrompt(Boolean(cachedInstallPrompt));
      /** Handles on installed for the current view.
       * @returns No value.
       */
      const onInstalled = () => {
        cachedInstallPrompt = undefined;
        setInstalled(true);
        setHasDeferredPrompt(false);
      };
      promptSubscribers.add(sync);
      window.addEventListener('appinstalled', onInstalled);
      return /** Runs the callback for the current operation. @returns No value. */ () => {
        promptSubscribers.delete(sync);
        window.removeEventListener('appinstalled', onInstalled);
      };
    },
    [],
  );

  if (
    isNativeMobile ||
    installed ||
    (!supportsWebInstall && !hasDeferredPrompt)
  ) {
    return null;
  }

  /** Handles install click.
   * @returns Promise that settles when the operation finishes.
   */
  async function handleInstallClick(): Promise<void> {
    if (busy) {
      return;
    }
    setBusy(true);
    setStatusMessage('');

    try {
      const nav = navigator as NavigatorWithInstall;
      if (supportsWebInstall && nav.install) {
        await nav.install();
        setInstalled(true);
        onAfterTrigger?.();
      } else if (cachedInstallPrompt) {
        const promptEvent = cachedInstallPrompt;
        cachedInstallPrompt = undefined;
        setHasDeferredPrompt(false);
        await promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        if (outcome === 'accepted') {
          setInstalled(true);
          onAfterTrigger?.();
        }
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setStatusMessage('Chưa thể mở hộp thoại cài đặt ứng dụng.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        aria-disabled={busy ? 'true' : undefined}
        onClick={
          /** Handles activation of this control. @returns No value. */ () =>
            void handleInstallClick()
        }
      >
        📲 Cài ứng dụng Pumo
      </button>
      {statusMessage && (
        <p className="caption" role="status">
          {statusMessage}
        </p>
      )}
    </>
  );
}
