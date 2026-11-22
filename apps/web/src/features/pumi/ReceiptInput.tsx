/** Purpose: Validate temporary receipt uploads, identify supported content by SHA-256 and release previews. */
import { useEffect, useRef, useState, type JSX, type ChangeEvent } from 'react';
import mealImage from '../../assets/receipts/meal-sample.png';
import bookImage from '../../assets/receipts/book-sample.png';
import { apiMode } from '../../app/data/api-client';
interface Props {
  onRecognize: (
    sample: 'meal' | 'book' | 'unknown',
    fingerprint: string,
    file: File,
  ) => Promise<void>;
  onCancel: () => void;
}
/** Render memory-only receipt input with an explicit recognition step. @param props Recognition and cancellation callbacks. @returns Receipt upload form. */
export function ReceiptInput({ onRecognize, onCancel }: Props): JSX.Element {
  const [url, setUrl] = useState('');
  const [hash, setHash] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
  /** Read selected image after type and size checks. @param event File input event. @returns Completion. */
  async function select(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) return;
    const generation = ++generationRef.current;
    setError('');
    setHash('');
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
      previewRef.current = URL.createObjectURL(file);
      setUrl(previewRef.current);
      fileRef.current = file;
      setHash(fingerprint);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Chưa đọc được ảnh');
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
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Chưa nhận diện được ảnh',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="phase2-card">
      <h2>
        {apiMode
          ? 'Nhận diện hóa đơn với Gemini'
          : 'Nhận diện mẫu từ ảnh hóa đơn'}
      </h2>
      <p>
        {apiMode
          ? 'Chọn JPEG hoặc PNG tối đa 5 MB. Bấm nhận diện để gửi ảnh đến Gemini.'
          : 'Tải JPG, PNG hoặc WebP tối đa 2 MB. Ảnh chỉ được giữ trong phiên đang mở.'}
      </p>
      <div className="phase2-actions">
        <a className="text-button" href={mealImage} download="meal-sample.png">
          Tải hóa đơn Quán cơm mẫu
        </a>
        <a className="text-button" href={bookImage} download="book-sample.png">
          Tải hóa đơn Sách mẫu
        </a>
      </div>
      <label htmlFor="receipt-upload">Chọn ảnh hóa đơn</label>
      <input
        id="receipt-upload"
        type="file"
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
      {url && (
        <img
          className="receipt-preview"
          src={url}
          alt="Ảnh hóa đơn vừa tải, chưa nhận diện"
        />
      )}
      <div className="dialog-actions">
        <button className="button-secondary" onClick={onCancel}>
          Hủy
        </button>
        <button
          className="button-primary"
          disabled={!hash || busy}
          onClick={
            /** Accept current still for recognition. @returns No value. */ () => {
              void recognize();
            }
          }
        >
          {apiMode ? 'Nhận diện hóa đơn' : 'Nhận diện mẫu'}
        </button>
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
