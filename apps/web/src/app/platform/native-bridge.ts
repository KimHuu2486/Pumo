/** Purpose: Bridge Capacitor native hardware features (Android back button, StatusBar and Camera) safely. */
import { App as CapacitorApp } from '@capacitor/app';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativeMobile } from './runtime';
import { captureSePayOAuthCallbackFromUrl } from './sepay-oauth';

const ROOT_HASHES = new Set([
  '',
  '#/',
  '#/overview',
  '#/login',
  '#/mod-portal',
]);

let shellInitialized = false;

/** Initializes native mobile status bar styling and Android hardware Back navigation.
 * @returns No value.
 */
export function initializeNativeMobileShell(): void {
  if (!isNativeMobile || shellInitialized) {
    return;
  }
  shellInitialized = true;

  void StatusBar.setStyle({ style: Style.Light }).catch(
    /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
      undefined,
  );
  void StatusBar.setBackgroundColor({ color: '#ffffff' }).catch(
    /** Handles a rejected asynchronous operation.
     * @returns Recovery result, if any.
     */
    () => undefined,
  );

  void CapacitorApp.addListener(
    'backButton',
    /** Runs the callback for the current operation. @returns No value. */ ({
      canGoBack,
    }) => {
      const openDialog =
        document.querySelector<HTMLDialogElement>('dialog[open]');
      if (openDialog) {
        openDialog.close();
        return;
      }

      const currentHash = window.location.hash.split('?')[0] ?? '';
      if (canGoBack && !ROOT_HASHES.has(currentHash)) {
        window.history.back();
        return;
      }

      void CapacitorApp.minimizeApp().catch(
        /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
          undefined,
      );
    },
  );

  void CapacitorApp.addListener(
    'appUrlOpen',
    /** Handles OS deep-link callbacks such as `vn.pumo.finance://oauth/sepay`. @param event Incoming URL payload. @returns No value. */ ({
      url,
    }) => {
      if (captureSePayOAuthCallbackFromUrl(url)) {
        window.location.hash = '#/wallets/sources';
      }
    },
  );

  void CapacitorApp.getLaunchUrl()
    .then(
      /** Handles cold-start OS deep-link launches such as `vn.pumo.finance://oauth/sepay`. @param result Launch URL payload returned by Capacitor. @returns No value. */ (
        result,
      ) => {
        if (result?.url && captureSePayOAuthCallbackFromUrl(result.url)) {
          window.location.hash = '#/wallets/sources';
        }
      },
    )
    .catch(
      /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
        undefined,
    );
}

/** Captures a receipt photo via the native device camera when running inside Capacitor.
 * @returns Result of type `Promise<string | null>`.
 */
export async function captureNativeCameraPhoto(): Promise<string | null> {
  if (!isNativeMobile) {
    return null;
  }
  const photo = await Camera.getPhoto({
    quality: 80,
    allowEditing: false,
    resultType: CameraResultType.DataUrl,
    source: CameraSource.Prompt,
    promptLabelHeader: 'Hóa đơn Pumi',
    promptLabelPhoto: 'Chọn từ thư viện ảnh',
    promptLabelPicture: 'Chụp ảnh hóa đơn',
  });
  return photo.dataUrl ?? null;
}
