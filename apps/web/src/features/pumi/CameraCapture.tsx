/** Purpose: Fullscreen receipt camera overlay with primary rear-lens selection, framing guide, torch toggle and in-overlay review. */
import { createPortal } from 'react-dom';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
  type SyntheticEvent,
} from 'react';
import {
  guideRect,
  orderBackCameras,
  pickMainBackCamera,
  type CameraDeviceCandidate,
} from './camera-geometry';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const stoppedStreams = new WeakSet<object>();

/** Stop every track on a MediaStream at most once across StrictMode or concurrent cleanups.
 * @param stream MediaStream instance to stop.
 * @returns Nothing.
 */
function stopMediaStreamOnce(stream: MediaStream): void {
  if (stoppedStreams.has(stream)) {
    return;
  }
  stoppedStreams.add(stream);
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

interface Props {
  onCapture: (blob: Blob) => void;
  onUpload: () => void;
  onClose: () => void;
  onError?: (reason: 'denied' | 'unavailable', message: string) => void;
  initialStreamPromise?: Promise<MediaStream>;
  testTools?: boolean;
}

interface ExtendedCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  zoom?: { min?: number; max?: number; step?: number };
  focusMode?: string[];
  facingMode?: string[];
  width?: { min?: number; max?: number };
}

interface ExtendedSettings extends MediaTrackSettings {
  zoom?: number;
  focusMode?: string;
}

interface DiagnosticsInfo {
  width?: number;
  height?: number;
  deviceId: string;
  zoom?: number;
  focusMode?: string;
  label: string;
}

/** Format a short device ID snippet for diagnostic display without exposing full hashes.
 * @param id Raw media device identifier.
 * @returns First 8 characters or dash when absent.
 */
function shortDeviceId(id: string | undefined): string {
  if (!id) {
    return '-';
  }
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** Read optional extended capabilities from a video track safely across browsers.
 * @param track Active video media track.
 * @returns Extended capability object or empty object when unsupported.
 */
function readTrackCapabilities(track: MediaStreamTrack): ExtendedCapabilities {
  try {
    if (typeof track.getCapabilities === 'function') {
      return track.getCapabilities() as ExtendedCapabilities;
    }
  } catch {
    // Ignore capability read errors on restricted WebViews.
  }
  return {};
}

/** Read optional extended settings from a video track safely across browsers.
 * @param track Active video media track.
 * @returns Extended settings object or empty object when unsupported.
 */
function readTrackSettings(track: MediaStreamTrack): ExtendedSettings {
  try {
    if (typeof track.getSettings === 'function') {
      return track.getSettings() as ExtendedSettings;
    }
  } catch {
    // Ignore settings read errors on restricted WebViews.
  }
  return {};
}

/** Render a fullscreen portal camera dialog for capturing and reviewing receipt photos.
 * @param props Capture, upload fallback, close, error and diagnostic tool callbacks.
 * @returns Portal dialog mounted directly on document.body.
 */
export function CameraCapture({
  onCapture,
  onUpload,
  onClose,
  onError,
  initialStreamPromise,
  testTools = false,
}: Props): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const claimedInitialPromise = useRef<Promise<MediaStream> | undefined>(
    undefined,
  );
  const callbacks = useRef({ onClose, onError });
  const mountedRef = useRef(true);
  const reqIdRef = useRef(0);
  const captureSeqRef = useRef(0);
  const previewUrlRef = useRef('');

  const [stage, setStage] = useState<'loading' | 'live' | 'review'>('loading');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [backCameras, setBackCameras] = useState<CameraDeviceCandidate[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(
    /** Reads current viewport size for framing guide calculations. @returns Viewport dimensions. */ () => ({
      width: typeof window !== 'undefined' ? window.innerWidth : 390,
      height: typeof window !== 'undefined' ? window.innerHeight : 844,
    }),
  );

  const stopStream = useCallback(
    /** Stops every track on the active camera stream and detaches the video element. @returns Nothing. */ () => {
      if (streamRef.current) {
        stopMediaStreamOnce(streamRef.current);
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setTorchOn(false);
      setTorchSupported(false);
    },
    [],
  );

  const revokePreview = useCallback(
    /** Revokes any in-memory object URL created for photo review. @returns Nothing. */ () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
      }
    },
    [],
  );

  const applyTrackDefaults = useCallback(
    /** Applies minimum zoom and continuous autofocus constraints when supported by the track, then refreshes capabilities and diagnostics. @param track Active video track. @returns Promise settling after optional constraints apply. */ async (
      track: MediaStreamTrack,
    ): Promise<void> => {
      const caps = readTrackCapabilities(track);
      const advanced: Record<string, unknown>[] = [];
      if (caps.zoom && typeof caps.zoom.min === 'number') {
        advanced.push({ zoom: caps.zoom.min });
      }
      if (
        Array.isArray(caps.focusMode) &&
        caps.focusMode.includes('continuous')
      ) {
        advanced.push({ focusMode: 'continuous' });
      }
      if (advanced.length > 0 && typeof track.applyConstraints === 'function') {
        try {
          await track.applyConstraints({
            advanced: advanced as MediaTrackConstraintSet[],
          });
        } catch {
          // Browsers may reject optional advanced constraints; continue gracefully.
        }
      }
      if (!mountedRef.current) {
        return;
      }
      const nextCaps = readTrackCapabilities(track);
      const settings = readTrackSettings(track);
      setTorchSupported(Boolean(nextCaps.torch));
      setTorchOn(false);
      setActiveDeviceId(settings.deviceId ?? null);
      setDiagnostics({
        width: settings.width,
        height: settings.height,
        deviceId: shortDeviceId(settings.deviceId),
        zoom: settings.zoom,
        focusMode: settings.focusMode,
        label: track.label || '',
      });
    },
    [],
  );

  const attachStream = useCallback(
    /** Binds a live MediaStream to the component ref and video element. @param stream Newly opened camera stream. @returns Active primary video track if present. */ (
      stream: MediaStream,
    ): MediaStreamTrack | null => {
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      const tracks =
        typeof stream.getVideoTracks === 'function'
          ? stream.getVideoTracks()
          : stream.getTracks();
      return tracks[0] ?? null;
    },
    [],
  );

  useEffect(
    /** Tracks the latest camera callbacks without restarting the stream. @returns No value. */
    () => {
      callbacks.current = { onClose, onError };
    },
    [onClose, onError],
  );

  const startCamera = useCallback(
    /** Opens a rear-facing camera stream, optionally targeting a specific deviceId, and prefers the primary main lens. @param preferredDeviceId Optional exact videoinput deviceId. @param autoPickMain Whether to enumerate devices and switch to the primary back camera on initial open. @returns Promise settling when the camera is ready or fails cleanly. */ async (
      preferredDeviceId?: string,
      autoPickMain = true,
    ): Promise<void> => {
      const reqId = ++reqIdRef.current;
      stopStream();
      setError('');
      setStage('loading');

      if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
        callbacks.current.onError?.(
          'unavailable',
          'Camera không khả dụng. Chuyển sang tải ảnh.',
        );
        callbacks.current.onClose();
        return;
      }

      const videoConstraint: MediaTrackConstraints = preferredDeviceId
        ? {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          };

      try {
        const pendingInitialStream =
          !preferredDeviceId &&
          autoPickMain &&
          initialStreamPromise !== claimedInitialPromise.current
            ? initialStreamPromise
            : undefined;
        if (pendingInitialStream)
          claimedInitialPromise.current = pendingInitialStream;
        let stream = pendingInitialStream
          ? await pendingInitialStream
          : await navigator.mediaDevices.getUserMedia({
              video: videoConstraint,
              audio: false,
            });
        if (!mountedRef.current || reqId !== reqIdRef.current) {
          stopMediaStreamOnce(stream);
          return;
        }

        if (
          autoPickMain &&
          !preferredDeviceId &&
          typeof navigator.mediaDevices.enumerateDevices === 'function'
        ) {
          try {
            const rawDevices = await navigator.mediaDevices.enumerateDevices();
            if (!mountedRef.current || reqId !== reqIdRef.current) {
              stopMediaStreamOnce(stream);
              return;
            }
            const candidates: CameraDeviceCandidate[] = rawDevices
              .filter(
                /** Keeps only video input devices. @param d Media device info. @returns Video input flag. */ (
                  d,
                ) => d.kind === 'videoinput' && Boolean(d.deviceId),
              )
              .map(
                /** Extracts label and optional InputDeviceInfo capabilities. @param d Video input device. @returns Normalized candidate. */ (
                  d,
                ) => {
                  const caps =
                    'getCapabilities' in d &&
                    typeof (d as InputDeviceInfo).getCapabilities === 'function'
                      ? ((
                          d as InputDeviceInfo
                        ).getCapabilities() as ExtendedCapabilities)
                      : {};
                  return {
                    deviceId: d.deviceId,
                    label: d.label || '',
                    maxWidth: caps.width?.max,
                    facing: caps.facingMode,
                  };
                },
              );
            const orderedBack = orderBackCameras(candidates);
            setBackCameras(orderedBack);
            const mainId = pickMainBackCamera(candidates);
            const currentTrack = (
              typeof stream.getVideoTracks === 'function'
                ? stream.getVideoTracks()
                : stream.getTracks()
            )[0];
            const currentId = currentTrack
              ? readTrackSettings(currentTrack).deviceId
              : undefined;
            if (mainId && mainId !== currentId) {
              stopMediaStreamOnce(stream);
              stream = await navigator.mediaDevices.getUserMedia({
                video: {
                  deviceId: { exact: mainId },
                  width: { ideal: 1920 },
                  height: { ideal: 1080 },
                },
                audio: false,
              });
              if (!mountedRef.current || reqId !== reqIdRef.current) {
                stopMediaStreamOnce(stream);
                return;
              }
            }
          } catch {
            // Keep initial stream if enumeration or re-opening fails.
          }
        }

        const track = attachStream(stream);
        if (track) {
          await applyTrackDefaults(track);
        }
        if (!mountedRef.current || reqId !== reqIdRef.current) {
          return;
        }
        setStage('live');
      } catch (caught) {
        if (!mountedRef.current || reqId !== reqIdRef.current) {
          return;
        }
        stopStream();
        const isDenied =
          caught instanceof Error && caught.name === 'NotAllowedError';
        const message = isDenied
          ? 'Chưa được cấp quyền camera. Thử lại hoặc tải ảnh.'
          : 'Camera không khả dụng. Chuyển sang tải ảnh.';
        callbacks.current.onError?.(
          isDenied ? 'denied' : 'unavailable',
          message,
        );
        callbacks.current.onClose();
      }
    },
    [applyTrackDefaults, attachStream, initialStreamPromise, stopStream],
  );

  useEffect(
    /** Opens the top-layer modal dialog, locks document scroll and starts the camera stream on mount. @returns Cleanup callback restoring scroll and stopping camera tracks. */ () => {
      mountedRef.current = true;
      const previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';

      const node = dialogRef.current;
      if (node && !node.open) {
        if (typeof node.showModal === 'function') {
          node.showModal();
        } else {
          node.setAttribute('open', '');
        }
      }

      let disposed = false;
      queueMicrotask(
        /** Starts only the final mounted effect when React probes cleanup in StrictMode. @returns No value. */
        () => {
          if (!disposed && !streamRef.current)
            void startCamera(undefined, true);
        },
      );

      return /** Releases scroll lock, camera streams and preview object URLs on unmount. @returns Nothing. */ () => {
        disposed = true;
        mountedRef.current = false;
        reqIdRef.current += 1;
        captureSeqRef.current += 1;
        stopStream();
        revokePreview();
        document.documentElement.style.overflow = previousOverflow;
        if (node?.open) {
          node.close();
        }
      };
    },
    [revokePreview, startCamera, stopStream],
  );

  useEffect(
    /** Re-attaches the active stream when the live video element mounts. @returns Nothing. */ () => {
      if (stage === 'live' && videoRef.current && streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
    },
    [stage],
  );

  useEffect(
    /** Keeps framing guide dimensions synchronized with window resizes and orientation changes. @returns Cleanup removing resize listener. */ () => {
      /** Updates stored viewport dimensions. @returns Nothing. */
      function handleResize(): void {
        setViewport({ width: window.innerWidth, height: window.innerHeight });
      }
      window.addEventListener('resize', handleResize);
      return /** Detaches resize listener. @returns Nothing. */ () => {
        window.removeEventListener('resize', handleResize);
      };
    },
    [],
  );

  const captureFrame = useCallback(
    /** Encodes the full live camera frame into a JPEG blob and transitions to fullscreen review. @returns Nothing. */ () => {
      const video = videoRef.current;
      if (!video) {
        setError('Không chụp được từ camera. Thử lại.');
        return;
      }
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setError('Không xử lý được khung hình camera.');
        return;
      }
      ctx.drawImage(video, 0, 0, width, height);
      const seqId = ++captureSeqRef.current;
      canvas.toBlob(
        /** Handles asynchronously encoded JPEG receipt image. @param blob Encoded image blob or null. @returns Nothing. */ (
          blob,
        ) => {
          if (!mountedRef.current || seqId !== captureSeqRef.current) {
            return;
          }
          stopStream();
          if (!blob || blob.size === 0 || blob.size > MAX_IMAGE_BYTES) {
            setError('Ảnh vượt quá 5 MB. Chụp lại hoặc tải ảnh.');
            void startCamera(activeDeviceId ?? undefined, false);
            return;
          }
          revokePreview();
          const url = URL.createObjectURL(blob);
          previewUrlRef.current = url;
          setCapturedBlob(blob);
          setPreviewUrl(url);
          setStage('review');
        },
        'image/jpeg',
        0.9,
      );
    },
    [activeDeviceId, revokePreview, startCamera, stopStream],
  );

  useEffect(
    /** Handles desktop Space/Enter keyboard capture when focus is not on another control. @returns Cleanup removing keydown listener. */ () => {
      /** Triggers shutter on Space/Enter during live preview when no button is focused. @param event Keyboard event. @returns Nothing. */
      function handleKeyDown(event: KeyboardEvent): void {
        if (stage !== 'live') {
          return;
        }
        if (event.key !== ' ' && event.key !== 'Enter') {
          return;
        }
        const active = document.activeElement;
        if (
          active &&
          (active.tagName === 'BUTTON' ||
            active.tagName === 'INPUT' ||
            active.tagName === 'A')
        ) {
          return;
        }
        event.preventDefault();
        captureFrame();
      }
      window.addEventListener('keydown', handleKeyDown);
      return /** Detaches keydown listener. @returns Nothing. */ () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    },
    [captureFrame, stage],
  );

  /** Toggles the camera flashlight torch when supported by the current track.
   * @returns Promise settling after applying the torch constraint.
   */
  async function toggleTorch(): Promise<void> {
    const stream = streamRef.current;
    if (!stream) {
      return;
    }
    const track = (
      typeof stream.getVideoTracks === 'function'
        ? stream.getVideoTracks()
        : stream.getTracks()
    )[0];
    if (!track || typeof track.applyConstraints !== 'function') {
      return;
    }
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      if (mountedRef.current) {
        setTorchOn(next);
      }
    } catch {
      // Ignore unsupported torch toggle failures.
    }
  }

  /** Cycles to the next available rear camera lens.
   * @returns Nothing.
   */
  function switchCamera(): void {
    if (backCameras.length < 2) {
      return;
    }
    const currentIdx = backCameras.findIndex(
      /** Matches current active device ID. @param cam Rear camera entry. @returns Match flag. */ (
        cam,
      ) => cam.deviceId === activeDeviceId,
    );
    const nextCamera = backCameras[(currentIdx + 1) % backCameras.length];
    if (nextCamera) {
      void startCamera(nextCamera.deviceId, false);
    }
  }

  /** Intercepts native dialog Esc cancellation so cleanup runs through onClose.
   * @param event Native dialog cancel event.
   * @returns Nothing.
   */
  function handleDialogCancel(event: SyntheticEvent<HTMLDialogElement>): void {
    event.preventDefault();
    onClose();
  }

  /** Discards the captured photo and returns to live camera preview.
   * @returns Nothing.
   */
  function handleRetake(): void {
    captureSeqRef.current += 1;
    revokePreview();
    setCapturedBlob(null);
    setPreviewUrl(null);
    void startCamera(activeDeviceId ?? undefined, false);
  }

  /** Confirms the captured photo and hands the blob back to CapturePreview.
   * @returns Nothing.
   */
  function handleUsePhoto(): void {
    if (!capturedBlob) {
      return;
    }
    const blob = capturedBlob;
    stopStream();
    revokePreview();
    onCapture(blob);
  }

  const guide = guideRect(viewport);
  const corner = Math.min(28, guide.width * 0.12);
  const gx = guide.x;
  const gy = guide.y;
  const gw = guide.width;
  const gh = guide.height;

  const content = (
    <dialog
      ref={dialogRef}
      className="camera-overlay"
      aria-label="Chụp hóa đơn"
      onCancel={handleDialogCancel}
    >
      <div className="camera-overlay-stage">
        {stage === 'review' && previewUrl ? (
          <img
            className="camera-overlay-review"
            src={previewUrl}
            alt="Ảnh hóa đơn vừa chụp"
          />
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="camera-overlay-video"
              aria-label="Xem trước từ camera"
            />
            <svg
              className="camera-overlay-guide capture-frame"
              viewBox={`0 0 ${viewport.width} ${viewport.height}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <mask id="pumo-camera-guide-mask">
                  <rect
                    x="0"
                    y="0"
                    width={viewport.width}
                    height={viewport.height}
                    fill="#ffffff"
                  />
                  <rect
                    x={gx}
                    y={gy}
                    width={gw}
                    height={gh}
                    rx="12"
                    fill="#000000"
                  />
                </mask>
              </defs>
              <rect
                x="0"
                y="0"
                width={viewport.width}
                height={viewport.height}
                fill="rgba(0, 0, 0, 0.35)"
                mask="url(#pumo-camera-guide-mask)"
              />
              <path
                d={[
                  `M ${gx} ${gy + corner} L ${gx} ${gy} L ${gx + corner} ${gy}`,
                  `M ${gx + gw - corner} ${gy} L ${gx + gw} ${gy} L ${gx + gw} ${gy + corner}`,
                  `M ${gx} ${gy + gh - corner} L ${gx} ${gy + gh} L ${gx + corner} ${gy + gh}`,
                  `M ${gx + gw - corner} ${gy + gh} L ${gx + gw} ${gy + gh} L ${gx + gw} ${gy + gh - corner}`,
                ].join(' ')}
                fill="none"
                stroke="#ffffff"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        )}

        <div className="camera-overlay-top">
          <button
            type="button"
            className="camera-overlay-btn"
            onClick={onClose}
          >
            Đóng
          </button>
          <div className="camera-overlay-top-right">
            {stage === 'live' && backCameras.length >= 2 && (
              <button
                type="button"
                className="camera-overlay-btn"
                onClick={switchCamera}
              >
                Đổi camera
              </button>
            )}
            {stage === 'live' && torchSupported && (
              <button
                type="button"
                className="camera-overlay-btn"
                onClick={
                  /** Toggles camera torch light. @returns Nothing. */ () =>
                    void toggleTorch()
                }
              >
                {torchOn ? 'Tắt đèn' : 'Bật đèn'}
              </button>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" className="camera-overlay-error">
            {error}
          </p>
        )}

        <div className="camera-overlay-bottom">
          {stage === 'review' ? (
            <div className="camera-overlay-review-actions">
              <button
                type="button"
                className="camera-overlay-btn"
                onClick={handleRetake}
              >
                Chụp lại
              </button>
              <button
                type="button"
                className="camera-overlay-primary"
                onClick={handleUsePhoto}
              >
                Dùng ảnh
              </button>
            </div>
          ) : (
            <div className="camera-overlay-live-actions">
              <button
                type="button"
                className="camera-overlay-btn"
                onClick={onUpload}
              >
                Tải ảnh
              </button>
              <button
                type="button"
                className="camera-overlay-shutter"
                aria-label="Chụp"
                disabled={stage !== 'live'}
                onClick={captureFrame}
              >
                <span className="camera-overlay-shutter-dot" />
              </button>
              <span className="camera-overlay-spacer" aria-hidden="true" />
            </div>
          )}

          {testTools && diagnostics && (
            <p className="camera-overlay-diagnostics">
              {`${diagnostics.width ?? '?'}×${diagnostics.height ?? '?'} | id:${diagnostics.deviceId} | zoom:${diagnostics.zoom ?? '-'} | focus:${diagnostics.focusMode ?? '-'} | ${diagnostics.label || 'unnamed'}`}
            </p>
          )}
        </div>
      </div>
    </dialog>
  );

  return createPortal(content, document.body);
}
