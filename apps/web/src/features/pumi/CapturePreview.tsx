/** Purpose: Support browser MediaDevices fullscreen camera capture, sample review and upload fallback for U506. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { resolveDemoTools } from '../../app/platform/demo-tools';
import mealImage from '../../assets/receipts/meal-sample.png';
import { CameraCapture } from './CameraCapture';
import {
  createSafeImagePreviewUrl,
  isSafeImagePreviewUrl,
} from './safe-image-url';

interface Props {
  onUse: (sample: 'meal', image: Blob) => Promise<void>;
  onUpload: () => void;
  onCancel: () => void;
  autoStart?: boolean;
  externalStreamPromise?: Promise<MediaStream>;
  disabled?: boolean;
  disabledReason?: string;
  testTools?: boolean;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Render receipt capture supporting fullscreen camera overlay, sample review and upload fallback.
 * @param props Capture completion, upload fallback, cancel callback and optional testTools flag.
 * @returns Rendered interface.
 */
export function CapturePreview({
  onUse,
  onUpload,
  onCancel,
  autoStart = false,
  externalStreamPromise,
  disabled = false,
  disabledReason,
  testTools = false,
}: Props): JSX.Element {
  const showTestTools =
    !apiMode &&
    (testTools ||
      resolveDemoTools(apiMode, [
        typeof window === 'undefined' ? '' : window.location.search,
      ]));
  const shouldAutoOpen = Boolean(autoStart && !showTestTools && !disabled);
  const canBrowserStream =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function';

  const [stage, setStage] = useState<'ready' | 'captured' | 'review'>('ready');
  const [cameraOpen, setCameraOpen] = useState(
    /** Open fullscreen camera overlay immediately when autoStart is active. @returns Initial open flag. */ () =>
      shouldAutoOpen && canBrowserStream,
  );
  const [initialStreamPromise, setInitialStreamPromise] = useState<
    Promise<MediaStream> | undefined
  >(
    /** Seed pre-requested camera stream from direct user gesture. @returns Stream promise or undefined. */ () =>
      shouldAutoOpen && canBrowserStream ? externalStreamPromise : undefined,
  );
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef('');
  const mountedRef = useRef(true);
  const cameraReqIdRef = useRef(0);
  const hadCameraErrorRef = useRef(false);
  const autoStartedFallbackRef = useRef(false);

  const revokePreviewUrl = useCallback(
    /** Releases any in-memory object URL for a captured photo. @returns No value. */ () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = '';
      }
    },
    [],
  );

  const invalidatePendingCapture = useCallback(
    /** Invalidates any in-flight camera permission request and frees preview memory. @returns No value. */ () => {
      cameraReqIdRef.current += 1;
      setCameraOpen(false);
      setInitialStreamPromise(undefined);
      revokePreviewUrl();
    },
    [revokePreviewUrl],
  );

  useEffect(
    /** Releases temporary preview URLs on unmount without resetting StrictMode initial state. @returns Cleanup function. */ () => {
      mountedRef.current = true;
      return /** Invalidates pending capture requests and revokes preview memory. @returns No value. */ () => {
        mountedRef.current = false;
        cameraReqIdRef.current += 1;
        revokePreviewUrl();
      };
    },
    [revokePreviewUrl],
  );

  /** Submits a reviewed image blob (or fallback sample) to U501 recognition.
   * @param overrideBlob Optional blob supplied directly from fullscreen CameraCapture review.
   * @returns Promise that settles when recognition submission finishes.
   */
  async function accept(overrideBlob?: Blob): Promise<void> {
    setBusy(true);
    setError('');
    try {
      let blob = overrideBlob ?? capturedBlob;
      if (!blob) {
        const response = await fetch(capturedPhoto ?? mealImage);
        if (!mountedRef.current) return;
        if (!response.ok) throw new Error('Không đọc được ảnh.');
        blob = await response.blob();
        if (!mountedRef.current) return;
      }
      if (blob.size <= 0 || blob.size > MAX_IMAGE_BYTES) {
        throw new Error('Ảnh vượt quá 5 MB. Chụp lại hoặc tải ảnh khác.');
      }
      await onUse('meal', blob);
      if (!mountedRef.current) return;
      revokePreviewUrl();
      setCapturedBlob(null);
      setCapturedPhoto(null);
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(
        caught instanceof Error ? caught.message : 'Chưa nhận diện được ảnh.',
      );
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  /** Opens the fullscreen browser camera overlay or the file-input fallback.
   * @returns Promise that settles when the camera opens or fails cleanly.
   */
  async function openDeviceCamera(): Promise<void> {
    if (disabled) return;
    invalidatePendingCapture();
    setError('');

    if (typeof navigator.mediaDevices?.getUserMedia === 'function') {
      const streamPromise = navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamPromise.catch(
        /** Prevent transient unhandled rejection before CameraCapture awaits it. @returns Undefined. */ () =>
          undefined,
      );
      setInitialStreamPromise(streamPromise);
      setCameraOpen(true);
      return;
    }

    mobileCameraInputRef.current?.click();
  }

  /** Handles image file captured via mobile browser file input fallback.
   * @param event File input change event.
   * @returns Promise that settles after preparing the preview.
   */
  async function handleBrowserCameraFile(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    if (
      !['image/jpeg', 'image/png'].includes(file.type) ||
      file.size > MAX_IMAGE_BYTES
    ) {
      setError('Chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
      return;
    }
    const reqId = ++cameraReqIdRef.current;
    try {
      const bytes = await file.arrayBuffer();
      if (!mountedRef.current || cameraReqIdRef.current !== reqId) {
        return;
      }
      const normalizedBlob = new Blob([bytes], { type: file.type });
      revokePreviewUrl();
      const url = createSafeImagePreviewUrl(normalizedBlob, [
        'image/jpeg',
        'image/png',
      ]);
      if (!url) {
        setError('Chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
        return;
      }
      objectUrlRef.current = url;
      setCapturedBlob(normalizedBlob);
      setCapturedPhoto(url);
      setStage('review');
      setError('');
    } catch {
      if (!mountedRef.current || cameraReqIdRef.current !== reqId) {
        return;
      }
      setError('Không đọc được ảnh vừa chụp.');
    }
  }

  /** Receives a confirmed receipt photo blob from the fullscreen CameraCapture overlay.
   * @param blob Confirmed receipt image blob.
   * @returns Nothing.
   */
  function handleFullscreenCapture(blob: Blob): void {
    revokePreviewUrl();
    const url = createSafeImagePreviewUrl(blob, ['image/jpeg', 'image/png']);
    if (!url) {
      setError('Chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
      setCameraOpen(false);
      return;
    }
    objectUrlRef.current = url;
    setCapturedBlob(blob);
    setCapturedPhoto(url);
    setStage('review');
    setCameraOpen(false);
    void accept(blob);
  }

  /** Records a camera permission or hardware error raised by the fullscreen overlay.
   * @param _reason Error category.
   * @param message User-facing Vietnamese error message.
   * @returns Nothing.
   */
  function handleCameraError(
    _reason: 'denied' | 'unavailable',
    message: string,
  ): void {
    hadCameraErrorRef.current = true;
    setCameraOpen(false);
    setUnavailable(true);
    setError(message);
  }

  /** Discards current capture and returns to the ready capture state.
   * @returns No value.
   */
  function retake(): void {
    invalidatePendingCapture();
    setCapturedBlob(null);
    setCapturedPhoto(null);
    setError('');
    setStage('ready');
  }

  /** Closes camera, clears temporary captured image and exits capture flow.
   * @returns No value.
   */
  function cancelCapture(): void {
    invalidatePendingCapture();
    setCapturedBlob(null);
    setCapturedPhoto(null);
    onCancel();
  }

  /** Stops any pending camera permission/capture and switches to image upload fallback.
   * @returns No value.
   */
  function switchToUpload(): void {
    invalidatePendingCapture();
    setCapturedBlob(null);
    setCapturedPhoto(null);
    onUpload();
  }

  useEffect(
    /** Trigger native/input camera automatically on mount when getUserMedia streaming is unavailable. @returns Nothing. */ () => {
      if (!shouldAutoOpen || canBrowserStream || autoStartedFallbackRef.current)
        return;
      autoStartedFallbackRef.current = true;
      void openDeviceCamera();
    },
  );

  const hideIdlePanel =
    cameraOpen && stage === 'ready' && !unavailable && !error && !showTestTools;

  const mobileCameraInput = (
    <input
      ref={mobileCameraInputRef}
      type="file"
      accept="image/jpeg,image/png"
      capture="environment"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={
        /** Handle captured photo file selection. @param event File input change event. @returns No value. */ (
          event,
        ) => {
          void handleBrowserCameraFile(event);
        }
      }
    />
  );

  const cameraOverlay = cameraOpen && (
    <CameraCapture
      initialStreamPromise={initialStreamPromise}
      onCapture={handleFullscreenCapture}
      onUpload={switchToUpload}
      onClose={
        /** Closes fullscreen camera overlay and returns cleanly to composer when cancelled without errors. @returns Nothing. */ () => {
          setCameraOpen(false);
          setInitialStreamPromise(undefined);
          if (hadCameraErrorRef.current) {
            hadCameraErrorRef.current = false;
            return;
          }
          if (!showTestTools && stage === 'ready') {
            cancelCapture();
          }
        }
      }
      onError={handleCameraError}
      testTools={showTestTools}
    />
  );

  if (hideIdlePanel) {
    return (
      <>
        {mobileCameraInput}
        {cameraOverlay}
      </>
    );
  }

  const safeCapturedPhoto =
    capturedPhoto && isSafeImagePreviewUrl(capturedPhoto) ? capturedPhoto : '';

  return (
    <div className="pumi-attachment-panel pumi-capture">
      <div className="pumi-attachment-head">
        <h2>Chụp hóa đơn</h2>
      </div>

      {mobileCameraInput}
      {cameraOverlay}

      {unavailable ? (
        <div>
          <p role="alert">
            Camera không khả dụng hoặc bị từ chối quyền truy cập.
          </p>
          <div className="phase2-actions">
            <button
              type="button"
              className="button-primary"
              onClick={switchToUpload}
            >
              Chuyển sang tải ảnh
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={
                /** Resets unavailable flag so user can retry camera permission. @returns No value. */ () => {
                  setUnavailable(false);
                  setError('');
                  if (!showTestTools) {
                    void openDeviceCamera();
                  }
                }
              }
            >
              Thử mở lại camera
            </button>
          </div>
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
              src={safeCapturedPhoto || mealImage}
              alt={
                safeCapturedPhoto
                  ? 'Ảnh hóa đơn vừa chụp từ thiết bị'
                  : 'Hóa đơn mẫu Quán cơm 50.000 đồng ngày 11/11/2026'
              }
            />
          )}
          <div className="dialog-actions pumi-capture-actions">
            <button type="button" className="secondary" onClick={cancelCapture}>
              Hủy
            </button>
            {stage === 'ready' && (
              <>
                {showTestTools && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={
                      /** Selects sample receipt in sandbox/desktop flow. @returns No value. */ () => {
                        revokePreviewUrl();
                        setCapturedBlob(null);
                        setCapturedPhoto(null);
                        setStage('captured');
                      }
                    }
                  >
                    Dùng ảnh mẫu
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={disabled}
                  title={disabled ? disabledReason : undefined}
                  onClick={
                    /** Requests camera access and opens fullscreen capture or native camera. @returns No value. */ () =>
                      void openDeviceCamera()
                  }
                >
                  Mở camera
                </button>
              </>
            )}
            {stage === 'captured' && (
              <button
                type="button"
                className="primary"
                onClick={
                  /** Transitions to review stage before submitting. @returns No value. */ () =>
                    setStage('review')
                }
              >
                Xem lại
              </button>
            )}
            {stage !== 'ready' && (
              <button type="button" className="secondary" onClick={retake}>
                Chụp lại
              </button>
            )}
            {stage === 'review' && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={
                  /** Submits the reviewed captured image for U501 OCR. @returns No value. */ () =>
                    void accept()
                }
              >
                Dùng ảnh
              </button>
            )}
            {showTestTools && (
              <button
                type="button"
                className="text-button"
                onClick={
                  /** Simulates camera denial or unavailability to verify fallback. @returns No value. */ () => {
                    setCameraOpen(false);
                    setUnavailable(true);
                  }
                }
              >
                Mô phỏng từ chối / không camera
              </button>
            )}
          </div>
        </>
      )}
      {unavailable && (
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={cancelCapture}>
            Hủy
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
