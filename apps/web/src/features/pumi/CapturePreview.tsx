/** Purpose: Support native Capacitor camera, mobile browser camera capture, and simulated sample fallback for Pumi receipts. */
import { useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import { captureNativeCameraPhoto } from '../../app/platform/native-bridge';
import { isNativeMobile } from '../../app/platform/runtime';
import mealImage from '../../assets/receipts/meal-sample.png';

interface Props {
  onUse: (sample: 'meal', image: Blob) => Promise<void>;
  onUpload: () => void;
  onCancel: () => void;
}

/** Render receipt capture supporting native camera on mobile and sample preview on desktop.
 * @returns Rendered interface.
 */
export function CapturePreview({
  onUse,
  onUpload,
  onCancel,
}: Props): JSX.Element {
  const [stage, setStage] = useState<'ready' | 'captured' | 'review'>('ready');
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);

  /** Handles accept for the current view.
   * @returns Promise that settles when the operation finishes.
   */
  async function accept(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(capturedPhoto ?? mealImage);
      if (!response.ok) throw new Error('Không đọc được ảnh.');
      await onUse('meal', await response.blob());
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Chưa nhận diện được mẫu',
      );
    } finally {
      setBusy(false);
    }
  }

  /** Opens device camera.
   * @returns Promise that settles when the operation finishes.
   */
  async function openDeviceCamera(): Promise<void> {
    setError('');
    if (isNativeMobile) {
      try {
        const dataUrl = await captureNativeCameraPhoto();
        if (dataUrl) {
          setCapturedPhoto(dataUrl);
          setStage('review');
        }
      } catch {
        setError('Đã hủy hoặc chưa cấp quyền camera trên thiết bị.');
      }
      return;
    }

    mobileCameraInputRef.current?.click();
  }

  /** Handles browser camera file.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function handleBrowserCameraFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload =
      /** Runs the callback for the current operation. @returns No value. */ () => {
        if (typeof reader.result === 'string') {
          setCapturedPhoto(reader.result);
          setStage('review');
          setError('');
        }
      };
    reader.onerror =
      /** Runs the callback for the current operation. @returns No value. */ () =>
        setError('Không đọc được ảnh từ camera.');
    reader.readAsDataURL(file);
  }

  return (
    <div className="phase2-card pumi-capture">
      <h2>
        {isNativeMobile
          ? 'Chụp hóa đơn từ Camera'
          : 'Chụp hóa đơn · Thiết bị & Mẫu'}
      </h2>
      <p>
        {import.meta.env.VITE_PUMO_API_MODE === 'true' &&
          'Bấm Dùng ảnh để gửi ảnh đến Gemini. '}
        {isNativeMobile
          ? 'Mở camera điện thoại để chụp trực tiếp hóa đơn.'
          : 'Mở camera điện thoại hoặc chụp thử bằng hóa đơn mẫu.'}
      </p>

      <input
        ref={mobileCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleBrowserCameraFile}
      />

      {unavailable ? (
        <div>
          <p>Camera không khả dụng hoặc bị từ chối quyền truy cập.</p>
          <button type="button" className="button-primary" onClick={onUpload}>
            Chuyển sang tải ảnh
          </button>
        </div>
      ) : (
        <>
          {stage === 'ready' ? (
            <div className="capture-frame">
              Đặt hóa đơn gọn trong khung chụp
            </div>
          ) : (
            <img
              className="receipt-preview"
              src={capturedPhoto ?? mealImage}
              alt={
                capturedPhoto
                  ? 'Ảnh hóa đơn vừa chụp từ thiết bị'
                  : 'Hóa đơn mẫu Quán cơm 50.000 đồng ngày 11/11/2026'
              }
            />
          )}
          <div className="phase2-actions">
            {stage === 'ready' && (
              <>
                <button
                  type="button"
                  className="button-primary"
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () =>
                      void openDeviceCamera()
                  }
                >
                  📷 Mở camera điện thoại
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () => {
                      setCapturedPhoto(null);
                      setStage('captured');
                    }
                  }
                >
                  Dùng ảnh mẫu
                </button>
              </>
            )}
            {stage === 'captured' && (
              <button
                type="button"
                className="button-primary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    setStage('review')
                }
              >
                Xem lại
              </button>
            )}
            {stage !== 'ready' && (
              <button
                type="button"
                className="button-secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () => {
                    setCapturedPhoto(null);
                    setStage('ready');
                  }
                }
              >
                Chụp lại
              </button>
            )}
            {stage === 'review' && (
              <button
                type="button"
                className="button-primary"
                disabled={busy}
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    void accept()
                }
              >
                Dùng ảnh
              </button>
            )}
            {!isNativeMobile && (
              <button
                type="button"
                className="text-button"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    setUnavailable(true)
                }
              >
                Mô phỏng từ chối / không camera
              </button>
            )}
          </div>
        </>
      )}
      <button type="button" className="button-secondary" onClick={onCancel}>
        Hủy
      </button>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
