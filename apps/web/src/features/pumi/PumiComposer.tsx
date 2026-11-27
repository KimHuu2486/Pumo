/** Purpose: Render the Pumi prompt composer, receipt image uploader and camera capture toggle controls. */
import type { FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { Icon } from '../../components/Button';
import { CapturePreview } from './CapturePreview';
import { ReceiptInput } from './ReceiptInput';

export type ComposerMode = 'text' | 'receipt' | 'capture';

interface PumiComposerProps {
  mode: ComposerMode;
  text: string;
  busy: boolean;
  onModeChange: (mode: ComposerMode) => void;
  onTextChange: (value: string) => void;
  onSubmit: (event: FormEvent) => Promise<void>;
  onRecognizeReceipt: (
    sample: 'meal' | 'book' | 'unknown',
    fingerprint: string,
    file: Blob,
  ) => Promise<void>;
}

/** Renders the inline text prompt form and optional receipt upload or capture drawers.
 * @param props Composer state and submission callbacks.
 * @returns Composer JSX element.
 */
export function PumiComposer({
  mode,
  text,
  busy,
  onModeChange,
  onTextChange,
  onSubmit,
  onRecognizeReceipt,
}: PumiComposerProps): JSX.Element {
  return (
    <div className="pumi-composer">
      {mode === 'receipt' && (
        <ReceiptInput
          onCancel={
            /** Releases attachment component and its object URL. @returns No value. */ () =>
              onModeChange('text')
          }
          onRecognize={onRecognizeReceipt}
        />
      )}
      {mode === 'capture' && (
        <CapturePreview
          onCancel={
            /** Leaves capture preview. @returns No value. */ () =>
              onModeChange('text')
          }
          onUpload={
            /** Switches to file upload drawer. @returns No value. */ () =>
              onModeChange('receipt')
          }
          onUse={
            /** Submits the reviewed captured receipt image. @param sample Known receipt. @param file Captured receipt blob. @returns Completion promise. */ (
              sample,
              file,
            ) => onRecognizeReceipt(sample, `capture:${sample}`, file)
          }
        />
      )}
      <form onSubmit={onSubmit}>
        <label className="sr-only" htmlFor="pumi-text">
          Yêu cầu của bạn
        </label>
        <textarea
          id="pumi-text"
          rows={2}
          maxLength={500}
          value={text}
          onChange={
            /** Updates composer text draft. @param event Input event. @returns No value. */ (
              event,
            ) => onTextChange(event.target.value)
          }
          placeholder={
            apiMode
              ? 'Hôm nay chi 50.000 tiền mặt ăn trưa'
              : 'Ví Tiền mặt còn bao nhiêu?'
          }
        />
        <div className="pumi-composer-actions">
          <button
            type="button"
            className="pumi-attachment-button"
            aria-label="Tải ảnh hóa đơn"
            title="Tải ảnh hóa đơn"
            aria-pressed={mode === 'receipt'}
            disabled={busy}
            onClick={
              /** Toggles receipt image upload drawer. @returns No value. */ () =>
                onModeChange(mode === 'receipt' ? 'text' : 'receipt')
            }
          >
            <Icon name="layers" />
          </button>
          <button
            type="button"
            className="pumi-attachment-button"
            aria-label="Chụp hóa đơn"
            title="Chụp hóa đơn"
            aria-pressed={mode === 'capture'}
            disabled={busy}
            onClick={
              /** Toggles camera capture preview drawer. @returns No value. */ () =>
                onModeChange(mode === 'capture' ? 'text' : 'capture')
            }
          >
            <Icon name="camera" />
          </button>
          <button className="button-primary" disabled={busy || !text.trim()}>
            {busy ? 'Đang xử lý…' : 'Gửi yêu cầu'}
          </button>
        </div>
      </form>
    </div>
  );
}
