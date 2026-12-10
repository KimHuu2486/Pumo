/** Purpose: Let the account owner choose or take a photo, crop it in a round frame and save or remove it in sandbox and API mode. */
import { clearAvatarCache } from '../../app/platform/avatar-cache';
import { useEffect, useRef, useState } from 'react';
import type {
  ChangeEvent,
  JSX,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import {
  deleteAvatar,
  uploadAvatar,
} from '../../app/adapters/http/identity-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { LocalAccount } from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { Avatar } from '../../components/Avatar';
import { Modal } from '../../components/Modal';
import {
  clampView,
  cropRect,
  encodeWithinLimit,
  type CropView,
} from './avatar-crop';

const OUTPUT_SIZE = 256;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const WRONG_TYPE = 'Chọn ảnh JPG, PNG hoặc WebP.';
const TOO_LARGE = 'Ảnh lớn hơn 10 MB. Chọn ảnh khác.';
const SAVE_FAILED = 'Không lưu được ảnh. Thử lại.';
const START_VIEW: CropView = { zoom: 1, offsetX: 0, offsetY: 0 };
const PAN_STEP = 8;
const ZOOM_STEP = 0.1;

interface AvatarDialogProps {
  account: LocalAccount;
  onClose: () => void;
}

/** Paint the current crop onto a square canvas. @param canvas Target canvas. @param image Decoded source image. @param view Zoom and pan. @param background Optional fill painted first, for formats without transparency. @returns Nothing. */
function drawCrop(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  view: CropView,
  background?: string,
): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
  }
  const rect = cropRect(
    { width: image.naturalWidth, height: image.naturalHeight },
    view,
    OUTPUT_SIZE,
  );
  context.drawImage(
    image,
    rect.sx,
    rect.sy,
    rect.sSize,
    rect.sSize,
    0,
    0,
    OUTPUT_SIZE,
    OUTPUT_SIZE,
  );
}

/** Convert a blob to a data URL for the sandbox profile command. @param blob Encoded image. @returns Data URL. */
function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise(
    /** Bridge FileReader events to a promise. @param resolve Success callback. @param reject Failure callback. @returns Nothing. */ (
      resolve,
      reject,
    ) => {
      const reader = new FileReader();
      reader.onload = /** Return the encoded string. @returns Nothing. */ () =>
        resolve(String(reader.result));
      reader.onerror = /** Report an unreadable blob. @returns Nothing. */ () =>
        reject(new Error(SAVE_FAILED));
      reader.readAsDataURL(blob);
    },
  );
}

/** Render the avatar dialog: pick a photo, crop it, then save or remove it.
 * @param props Current account and close callback.
 * @returns Modal with file inputs, crop canvas and actions.
 */
export function AvatarDialog({
  account,
  onClose,
}: AvatarDialogProps): JSX.Element {
  const { token, dispatchAccount, refreshAfterWrite, clearSession } =
    useWorkspace();
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<CropView>(START_VIEW);
  const [pending, setPending] = useState<'' | 'save' | 'remove'>('');
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const pickRef = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const hasAvatar = Boolean(apiMode ? account.avatarUpdatedAt : account.avatar);

  /** Apply a view change and keep it inside the reachable area. @param change Function producing the next view. @returns Nothing. */
  function updateView(change: (current: CropView) => CropView): void {
    if (!image) return;
    setView(
      /** Clamp the requested view. @param current Previous view. @returns Reachable view. */ (
        current,
      ) =>
        clampView(
          { width: image.naturalWidth, height: image.naturalHeight },
          change(current),
          OUTPUT_SIZE,
        ),
    );
  }

  useEffect(
    /** Repaint the preview after the image or view changes. @returns Nothing. */ () => {
      if (image && canvasRef.current) {
        drawCrop(canvasRef.current, image, view);
      }
    },
    [image, view],
  );

  useEffect(
    /** Zoom with the mouse wheel without scrolling the dialog; React's wheel listener is passive. @returns Listener cleanup. */ () => {
      const canvas = canvasRef.current;
      if (!canvas || !image) return;
      const source = image;
      /** Zoom one step per wheel tick. @param event Wheel event. @returns Nothing. */
      function handleWheel(event: WheelEvent): void {
        event.preventDefault();
        const step = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
        setView(
          /** Clamp the zoomed view. @param current Previous view. @returns Reachable view. */ (
            current,
          ) =>
            clampView(
              { width: source.naturalWidth, height: source.naturalHeight },
              { ...current, zoom: current.zoom + step },
              OUTPUT_SIZE,
            ),
        );
      }
      canvas.addEventListener('wheel', handleWheel, { passive: false });
      return /** Detach the wheel listener. @returns Nothing. */ () =>
        canvas.removeEventListener('wheel', handleWheel);
    },
    [image],
  );

  /** Validate and decode the chosen file before showing the crop step. @param event File input change. @returns Promise settling after decoding. */
  async function chooseFile(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const pick = ++pickRef.current;
    setImage(null);
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError(WRONG_TYPE);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError(TOO_LARGE);
      return;
    }
    setError('');
    const url = URL.createObjectURL(file);
    const next = new Image();
    next.src = url;
    try {
      await next.decode();
      if (pick !== pickRef.current) return;
      if (!next.naturalWidth || !next.naturalHeight) {
        setError(WRONG_TYPE);
        return;
      }
      setView(START_VIEW);
      setImage(next);
    } catch {
      if (pick === pickRef.current) setError(WRONG_TYPE);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Start dragging the photo. @param event Pointer event. @returns Nothing. */
  function startDrag(event: ReactPointerEvent<HTMLCanvasElement>): void {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY };
  }

  /** Pan by the pointer movement, converted from CSS pixels to canvas pixels. @param event Pointer event. @returns Nothing. */
  function moveDrag(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const last = dragRef.current;
    if (!last) return;
    const ratio =
      OUTPUT_SIZE / event.currentTarget.getBoundingClientRect().width;
    const dx = (event.clientX - last.x) * ratio;
    const dy = (event.clientY - last.y) * ratio;
    dragRef.current = { x: event.clientX, y: event.clientY };
    updateView(
      /** Shift the photo. @param current Previous view. @returns Moved view. */ (
        current,
      ) => ({
        ...current,
        offsetX: current.offsetX + dx,
        offsetY: current.offsetY + dy,
      }),
    );
  }

  /** Stop dragging. @returns Nothing. */
  function endDrag(): void {
    dragRef.current = null;
  }

  /** Pan with arrow keys and zoom with plus or minus. @param event Keyboard event. @returns Nothing. */
  function handleKey(event: KeyboardEvent<HTMLCanvasElement>): void {
    const moves: Record<string, [number, number, number]> = {
      ArrowLeft: [-PAN_STEP, 0, 0],
      ArrowRight: [PAN_STEP, 0, 0],
      ArrowUp: [0, -PAN_STEP, 0],
      ArrowDown: [0, PAN_STEP, 0],
      '+': [0, 0, ZOOM_STEP],
      '=': [0, 0, ZOOM_STEP],
      '-': [0, 0, -ZOOM_STEP],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    updateView(
      /** Apply the keyboard step. @param current Previous view. @returns Adjusted view. */ (
        current,
      ) => ({
        zoom: current.zoom + move[2],
        offsetX: current.offsetX + move[0],
        offsetY: current.offsetY + move[1],
      }),
    );
  }

  /** Export the crop as a small WebP or JPEG blob. @param source Decoded image. @returns Blob within 128 KiB, or null. */
  function exportCrop(source: HTMLImageElement): Promise<Blob | null> {
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    return encodeWithinLimit(
      /** Paint and encode one attempt. @param type MIME type. @param quality Encoder quality. @returns Encoded blob. */ (
        type,
        quality,
      ) => {
        drawCrop(
          canvas,
          source,
          view,
          type === 'image/jpeg' ? '#ffffff' : undefined,
        );
        return new Promise<Blob | null>(
          /** Bridge toBlob to a promise. @param resolve Success callback. @returns Nothing. */ (
            resolve,
          ) => canvas.toBlob(resolve, type, quality),
        );
      },
    );
  }

  /** Persist the sandbox profile with a new or cleared photo. @param avatar Data URL, or undefined to remove. @returns Promise rejecting when the command is refused. */
  async function saveSandbox(avatar: string | undefined): Promise<void> {
    const result = await dispatchAccount({
      type: 'account.updateProfile',
      name: account.name,
      phone: account.phone,
      avatar,
    });
    if (result.error) throw new Error(result.error);
  }

  /** Run one save or remove attempt, keeping the dialog open on failure. @param kind Action being performed. @param work Operation to run. @returns Promise settling after the attempt. */
  async function commit(
    kind: 'save' | 'remove',
    work: () => Promise<void>,
  ): Promise<void> {
    if (pending) return;
    setPending(kind);
    setError('');
    try {
      await work();
      onClose();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await clearSession();
        return;
      }
      setError(
        failure instanceof ApiError && failure.status === 415
          ? WRONG_TYPE
          : failure instanceof ApiError &&
              (failure.status === 400 ||
                failure.status === 413 ||
                failure.status === 429) &&
              failure.message
            ? failure.message
            : SAVE_FAILED,
      );
    } finally {
      setPending('');
    }
  }

  /** Crop, compress and store the chosen photo. @returns Promise settling after saving. */
  function save(): Promise<void> {
    return commit(
      'save',
      /** Encode then send to the active persistence mode. @returns Promise settling after the write. */ async () => {
        if (!image) return;
        const blob = await exportCrop(image);
        if (!blob) throw new Error(SAVE_FAILED);
        if (apiMode) {
          await uploadAvatar(token, blob);
          await refreshAfterWrite();
        } else {
          await saveSandbox(await readAsDataUrl(blob));
        }
      },
    );
  }

  /** Delete the stored photo so initials show again. @returns Promise settling after removal. */
  function remove(): Promise<void> {
    return commit(
      'remove',
      /** Delete in the active persistence mode. @returns Promise settling after the write. */ async () => {
        if (apiMode) {
          await deleteAvatar(token);
          clearAvatarCache();
          await refreshAfterWrite();
        } else {
          await saveSandbox(undefined);
        }
      },
    );
  }

  return (
    <Modal title="Ảnh đại diện" onClose={onClose}>
      <div className="avatar-dialog">
        {error && (
          <p className="error-banner" role="alert">
            {error}
          </p>
        )}
        <input
          ref={fileRef}
          type="file"
          hidden
          data-testid="avatar-file"
          accept={ACCEPTED_TYPES.join(',')}
          onChange={
            /** Load the picked file. @param event Input change. @returns Nothing. */ (
              event,
            ) => void chooseFile(event)
          }
        />
        <input
          ref={cameraRef}
          type="file"
          hidden
          accept={ACCEPTED_TYPES.join(',')}
          capture="user"
          onChange={
            /** Load the captured photo. @param event Input change. @returns Nothing. */ (
              event,
            ) => void chooseFile(event)
          }
        />
        {image ? (
          <div className="avatar-crop">
            <canvas
              ref={canvasRef}
              className="avatar-crop-canvas"
              width={OUTPUT_SIZE}
              height={OUTPUT_SIZE}
              tabIndex={0}
              role="img"
              aria-label="Khung cắt ảnh"
              aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + -"
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={handleKey}
            />
            <label className="avatar-zoom">
              <span>Phóng to</span>
              <input
                type="range"
                min={1}
                max={4}
                step={0.01}
                value={view.zoom}
                onChange={
                  /** Zoom from the slider. @param event Range change. @returns Nothing. */ (
                    event,
                  ) => {
                    const zoom = Number(event.target.value);
                    updateView(
                      /** Replace the zoom factor. @param current Previous view. @returns Zoomed view. */ (
                        current,
                      ) => ({ ...current, zoom }),
                    );
                  }
                }
              />
            </label>
          </div>
        ) : (
          <div className="avatar-current">
            <Avatar account={account} size={96} />
          </div>
        )}
        <div className="avatar-pickers">
          <button
            type="button"
            className="secondary"
            disabled={Boolean(pending)}
            onClick={
              /** Open the file chooser. @returns Nothing. */ () =>
                fileRef.current?.click()
            }
          >
            Chọn ảnh
          </button>
          <button
            type="button"
            className="secondary avatar-take-photo"
            disabled={Boolean(pending)}
            onClick={
              /** Open the front camera on touch devices. @returns Nothing. */ () =>
                cameraRef.current?.click()
            }
          >
            Chụp ảnh
          </button>
        </div>
        <div className="dialog-actions">
          {hasAvatar && (
            <button
              type="button"
              className="text-button avatar-remove"
              disabled={Boolean(pending)}
              onClick={
                /** Remove the stored photo. @returns Nothing. */ () =>
                  void remove()
              }
            >
              Bỏ ảnh
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={Boolean(pending)}
            onClick={onClose}
          >
            Hủy
          </button>
          <button
            type="button"
            className="primary"
            disabled={!image || Boolean(pending)}
            onClick={
              /** Save the cropped photo. @returns Nothing. */ () => void save()
            }
          >
            {pending === 'save' ? 'Đang lưu…' : 'Lưu ảnh'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
