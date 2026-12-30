/** Purpose: Validate temporary receipt uploads, identify supported content by SHA-256 and release previews. */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
  type RefObject,
} from 'react';
import { apiMode } from '../../app/data/api-client';
import {
  createSafeImagePreviewUrl,
  isSafeImagePreviewUrl,
} from './safe-image-url';
interface Props {
  inputRef?: RefObject<HTMLInputElement | null>;
  promptVisible?: boolean;
  onFilePicked?: () => void;
  onRecognize: (
    sample: 'meal' | 'book' | 'unknown',
    fingerprint: string,
    file: File,
  ) => Promise<void>;
  onCancel: () => void;
}
/** Render memory-only receipt input with an explicit recognition step. @param props Recognition and cancellation callbacks. @returns Receipt upload form. */
export function ReceiptInput({
  inputRef,
  promptVisible = false,
  onFilePicked,
  onRecognize,
  onCancel,
}: Props): JSX.Element {
  const uploadId = useId();
  const [url, setUrl] = useState('');
  const [hash, setHash] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const activeInputRef = inputRef ?? fallbackInputRef;
  const fileRef = useRef<File | null>(null);
  const previewRef = useRef('');
  const generationRef = useRef(0);
  useEffect(
    /** Release preview on navigation and cancellation. @returns Cleanup. */ () =>
      /** Release the selected object URL and cancel pending file reads. @returns Nothing. */ () => {
        generationRef.current++;
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      },
    [],
  );
  /** Clear current receipt selection and return to idle composer. @returns Nothing. */
  function clearSelection(): void {
    generationRef.current++;
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = '';
    }
    fileRef.current = null;
    setUrl('');
    setHash('');
    setFileName('');
    setError('');
    if (activeInputRef.current) activeInputRef.current.value = '';
    onCancel();
  }
  /** Read selected image after type and size checks. @param event File input event. @returns Completion. */
  async function select(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) return;
    onFilePicked?.();
    const generation = ++generationRef.current;
    setError('');
    setHash('');
    setFileName('');
    fileRef.current = null;
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = '';
      setUrl('');
    }
    if (
      !(
        apiMode
          ? ['image/jpeg', 'image/png']
          : ['image/jpeg', 'image/png', 'image/webp']
      ).includes(file.type) ||
      file.size > (apiMode ? 5 : 2) * 1024 * 1024
    ) {
      setError(
        apiMode
          ? 'Chọn JPEG hoặc PNG tối đa 5 MB.'
          : 'Chọn ảnh JPG, PNG hoặc WebP tối đa 2 MB.',
      );
      event.target.value = '';
      return;
    }
    try {
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      if (generationRef.current !== generation) return;
      const fingerprint = Array.from(new Uint8Array(digest))
        .map(
          /** Format digest byte. @param item Byte. @returns Hex text. */ (
            item,
          ) => item.toString(16).padStart(2, '0'),
        )
        .join('');
      const allowedTypes = apiMode
        ? ['image/jpeg', 'image/png']
        : ['image/jpeg', 'image/png', 'image/webp'];
      const previewUrl = createSafeImagePreviewUrl(
        new Blob([bytes], { type: file.type }),
        allowedTypes,
      );
      if (!previewUrl) {
        setError(
          apiMode
            ? 'Chọn JPEG hoặc PNG tối đa 5 MB.'
            : 'Chọn ảnh JPG, PNG hoặc WebP tối đa 2 MB.',
        );
        return;
      }
      previewRef.current = previewUrl;
      setUrl(previewUrl);
      setFileName(file.name);
      fileRef.current = file;
      setHash(fingerprint);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Chưa đọc được ảnh');
    } finally {
      event.target.value = '';
    }
  }
  /** Match content identity independently from the upload name. @returns Completion. */
  async function recognize(): Promise<void> {
    if (!hash || !fileRef.current) return;
    setBusy(true);
    setError('');
    try {
      await onRecognize(
        hash ===
          '62ee07b4bcae6636c177c7415756337984bff81edadf337cdef2364f0687b746'
          ? 'meal'
          : hash ===
              '01be6403ffb9a5642ad4090d474b0d2fa6d39231f96acef29363c40c23c6b7ca'
            ? 'book'
            : 'unknown',
        hash,
        fileRef.current,
      );
      if (previewRef.current) {
        URL.revokeObjectURL(previewRef.current);
        previewRef.current = '';
      }
      fileRef.current = null;
      setUrl('');
      setHash('');
      setFileName('');
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Chưa nhận diện được ảnh',
      );
    } finally {
      setBusy(false);
    }
  }
  const hiddenInput = (
    <>
      <label htmlFor={uploadId} className="sr-only">
        Chọn ảnh hóa đơn
      </label>
      <input
        ref={activeInputRef}
        id={uploadId}
        type="file"
        className="sr-only"
        accept={
          apiMode ? 'image/jpeg,image/png' : 'image/jpeg,image/png,image/webp'
        }
        onChange={
          /** Read a selected image. @param event Input event. @returns No value. */ (
            event,
          ) => {
            void select(event);
          }
        }
      />
    </>
  );
  if (!url && !error && !promptVisible) {
    return hiddenInput;
  }
  const safePreviewUrl = url && isSafeImagePreviewUrl(url) ? url : '';
  return (
    <div className="pumi-attachment-panel">
      {hiddenInput}
      <div className="pumi-attachment-head">
        <h2>
          {apiMode
            ? 'Nhận diện hóa đơn với Gemini'
            : 'Nhận diện từ ảnh hóa đơn'}
        </h2>
        {safePreviewUrl && fileName && <p className="caption">{fileName}</p>}
      </div>
      {safePreviewUrl && (
        <img
          className="receipt-preview"
          src={safePreviewUrl}
          alt="Ảnh hóa đơn vừa tải, chưa nhận diện"
        />
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={clearSelection}>
          Hủy
        </button>
        <button
          type="button"
          className="secondary"
          onClick={
            /** Open native file picker to select or replace receipt image. @returns Nothing. */ () =>
              activeInputRef.current?.click()
          }
        >
          {url ? 'Chọn ảnh khác' : 'Chọn ảnh'}
        </button>
        {url && (
          <button
            type="button"
            className="primary"
            disabled={!hash || busy}
            onClick={
              /** Accept current still for recognition. @returns No value. */ () => {
                void recognize();
              }
            }
          >
            {busy
              ? 'Đang nhận diện…'
              : apiMode
                ? 'Nhận diện hóa đơn'
                : 'Nhận diện mẫu'}
          </button>
        )}
      </div>
    </div>
  );
}
