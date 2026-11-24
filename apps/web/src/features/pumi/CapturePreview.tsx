/** Purpose: Support browser MediaDevices camera permission, live capture, review, retake, cancellation and upload fallback for U506. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import { captureNativeCameraPhoto } from '../../app/platform/native-bridge';
import { isNativeMobile } from '../../app/platform/runtime';
import mealImage from '../../assets/receipts/meal-sample.png';

interface Props {
  onUse: (sample: 'meal', image: Blob) => Promise<void>;
  onUpload: () => void;
  onCancel: () => void;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Render receipt capture supporting camera permission, live preview, review, retake, cancellation and upload fallback.
 * @param props Capture completion, upload fallback and cancel callbacks.
 * @returns Rendered interface.
 */
export function CapturePreview({
  onUse,
  onUpload,
  onCancel,
}: Props): JSX.Element {
  const [stage, setStage] = useState<'ready' | 'live' | 'captured' | 'review'>(
    'ready',
  );
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mobileCameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef('');
  const mountedRef = useRef(true);
  const cameraReqIdRef = useRef(0);
  const captureSeqIdRef = useRef(0);

  const stopCamera = useCallback(
    /** Stops any active MediaStream tracks and clears the video element. @returns No value. */ () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    },
    [],
  );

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
    /** Invalidates any in-flight camera permission or canvas encoding callback and frees resources. @returns No value. */ () => {
      cameraReqIdRef.current += 1;
      captureSeqIdRef.current += 1;
      stopCamera();
      revokePreviewUrl();
    },
    [revokePreviewUrl, stopCamera],
  );

  useEffect(
    /** Releases camera streams and temporary preview URLs on unmount. @returns Cleanup function. */ () => {
      mountedRef.current = true;
      return /** Stops camera hardware, invalidates pending permission requests and revokes preview memory. @returns No value. */ () => {
        mountedRef.current = false;
        invalidatePendingCapture();
      };
    },
    [invalidatePendingCapture],
  );

  useEffect(
    /** Binds the active MediaStream to the live video element when entering live stage. @returns No value. */ () => {
      if (stage === 'live' && videoRef.current && streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
    },
    [stage],
  );

  /** Submits the reviewed captured image (or sample image) to U501 recognition.
   * @returns Promise that settles when recognition submission finishes.
   */
  async function accept(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      stopCamera();
      let blob = capturedBlob;
      if (!blob) {
        const response = await fetch(capturedPhoto ?? mealImage);
        if (!mountedRef.current) return;
        if (!response.ok) throw new Error('Không đọc được ảnh.');
        blob = await response.blob();
        if (!mountedRef.current) return;
      }
      if (blob.size <= 0 || blob.size > MAX_IMAGE_BYTES) {
        throw new Error(
          'Ảnh chụp vượt quá 5 MB. Vui lòng chụp lại hoặc tải ảnh khác.',
        );
      }
      await onUse('meal', blob);
      if (!mountedRef.current) return;
      revokePreviewUrl();
      setCapturedBlob(null);
      setCapturedPhoto(null);
    } catch (caught) {
      if (!mountedRef.current) return;
      setError(
        caught instanceof Error ? caught.message : 'Chưa nhận diện được ảnh',
      );
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  /** Requests camera permission only after user action and starts live preview or native camera.
   * @returns Promise that settles when the camera opens or fails cleanly.
   */
  async function openDeviceCamera(): Promise<void> {
    invalidatePendingCapture();
    const reqId = cameraReqIdRef.current;
    setError('');
    if (isNativeMobile) {
      try {
        const dataUrl = await captureNativeCameraPhoto();
        if (!mountedRef.current || reqId !== cameraReqIdRef.current) return;
        if (dataUrl) {
          revokePreviewUrl();
          setCapturedBlob(null);
          setCapturedPhoto(dataUrl);
          setStage('review');
        }
      } catch {
        if (!mountedRef.current || reqId !== cameraReqIdRef.current) return;
        setUnavailable(true);
        setError('Đã hủy hoặc chưa cấp quyền camera trên thiết bị.');
      }
      return;
    }

    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!mountedRef.current || reqId !== cameraReqIdRef.current) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }
        streamRef.current = stream;
        setStage('live');
        return;
      } catch (caught) {
        if (!mountedRef.current || reqId !== cameraReqIdRef.current) return;
        stopCamera();
        setUnavailable(true);
        const message =
          caught instanceof Error && caught.name === 'NotAllowedError'
            ? 'Bạn đã từ chối quyền truy cập camera. Hãy chuyển sang tải ảnh hoặc thử lại.'
            : 'Camera không khả dụng hoặc gặp sự cố khi mở. Bạn có thể chuyển sang tải ảnh.';
        setError(message);
        return;
      }
    }

    mobileCameraInputRef.current?.click();
  }

  /** Captures one still frame from the active live camera video into a JPEG blob and closes the camera.
   * @returns No value.
   */
  function captureFromLiveVideo(): void {
    const video = videoRef.current;
    if (!video) {
      setUnavailable(true);
      setError('Không thể chụp từ luồng camera. Hãy chuyển sang tải ảnh.');
      stopCamera();
      return;
    }

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      stopCamera();
      setError('Không xử lý được khung hình camera.');
      return;
    }

    ctx.drawImage(video, 0, 0, width, height);
    const capId = ++captureSeqIdRef.current;
    canvas.toBlob(
      /** Handles encoded JPEG blob from the captured canvas frame. @param blob Encoded image blob or null. @returns No value. */ (
        blob,
      ) => {
        if (!mountedRef.current || capId !== captureSeqIdRef.current) {
          return;
        }
        stopCamera();
        if (!blob || blob.size === 0 || blob.size > MAX_IMAGE_BYTES) {
          setError('Không tạo được ảnh hóa đơn hợp lệ (tối đa 5 MB).');
          setStage('ready');
          return;
        }
        revokePreviewUrl();
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setCapturedBlob(blob);
        setCapturedPhoto(url);
        setStage('review');
      },
      'image/jpeg',
      0.9,
    );
  }

  /** Handles image file captured via mobile browser file input fallback.
   * @param event File input change event.
   * @returns No value.
   */
  function handleBrowserCameraFile(event: ChangeEvent<HTMLInputElement>): void {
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
    revokePreviewUrl();
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setCapturedBlob(file);
    setCapturedPhoto(url);
    setStage('review');
    setError('');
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

  return (
    <div className="phase2-card pumi-capture">
      <h2>
        {isNativeMobile
          ? 'Chụp hóa đơn từ Camera'
          : 'Chụp hóa đơn · Camera & Mẫu'}
      </h2>
      <p>
        {import.meta.env.VITE_PUMO_API_MODE === 'true' &&
          'Bấm Dùng ảnh để gửi ảnh đến Gemini. '}
        {isNativeMobile
          ? 'Mở camera điện thoại để chụp trực tiếp hóa đơn.'
          : 'Cấp quyền camera để chụp trực tiếp, xem lại rồi mới gửi nhận diện.'}
      </p>

      <input
        ref={mobileCameraInputRef}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleBrowserCameraFile}
      />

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
          ) : stage === 'live' ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="receipt-preview"
              aria-label="Xem trước từ camera"
            />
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
                    /** Requests camera access and opens preview. @returns No value. */ () =>
                      void openDeviceCamera()
                  }
                >
                  📷 Mở camera
                </button>
                <button
                  type="button"
                  className="button-secondary"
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
              </>
            )}
            {stage === 'live' && (
              <button
                type="button"
                className="button-primary"
                onClick={captureFromLiveVideo}
              >
                Chụp ảnh
              </button>
            )}
            {stage === 'captured' && (
              <button
                type="button"
                className="button-primary"
                onClick={
                  /** Transitions to review stage before submitting. @returns No value. */ () =>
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
                onClick={retake}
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
                  /** Submits the reviewed captured image for U501 OCR. @returns No value. */ () =>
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
                  /** Simulates camera denial or unavailability to verify fallback. @returns No value. */ () => {
                    stopCamera();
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
      <button
        type="button"
        className="button-secondary"
        onClick={cancelCapture}
      >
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
