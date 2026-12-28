/** Purpose: Render the shared one-time-code input, resend and cancellation controls. */
import { useState } from 'react';
import type { FormEvent, JSX, ReactNode } from 'react';
import { Field } from '../../components/FormField';
interface OtpFormProps {
  purpose: 'register' | 'reset';
  pending: boolean;
  onVerify: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
  onCancel: () => void;
  children?: ReactNode;
}
/** Render OTP verification without exposing the deterministic integration code. @param props Form callbacks, pending state and optional password fields. @returns Verification form. */
export function OtpForm({
  purpose,
  pending,
  onVerify,
  onResend,
  onCancel,
  children,
}: OtpFormProps): JSX.Element {
  const [code, setCode] = useState('');
  /** Submit the current code once. @param event Form submission. @returns Completion. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!pending) await onVerify(code);
  }
  return (
    <form className="phase2-form" onSubmit={submit}>
      <p>
        {purpose === 'register'
          ? 'Mã xác minh có hiệu lực 5 phút. Bạn có tối đa 3 lần thử và có thể yêu cầu gửi lại sau 15 phút.'
          : 'Mã xác minh có hiệu lực 5 phút. Bạn có tối đa 3 lần thử và 3 lần gửi trong 15 phút.'}
      </p>
      <Field id="verification-code" label="Mã xác minh">
        <input
          id="verification-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={
            /** Store the entered code. @param event Input change. @returns No value. */ (
              event,
            ) => setCode(event.target.value)
          }
        />
      </Field>
      {children}
      <div className="dialog-actions">
        <button
          className="secondary"
          type="button"
          disabled={pending}
          onClick={onCancel}
        >
          Hủy xác minh
        </button>
        <button
          className="secondary"
          type="button"
          disabled={pending}
          onClick={onResend}
        >
          Gửi lại mã
        </button>
        <button className="primary" disabled={pending || code.length !== 6}>
          {pending ? 'Đang xác minh…' : 'Xác minh'}
        </button>
      </div>
    </form>
  );
}
