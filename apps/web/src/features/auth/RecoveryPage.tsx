/** Purpose: Reset an existing or Google-only account password through the same bounded OTP flow. */
import { useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { Field } from '../../components/FormField';
import { OtpForm } from './OtpForm';
interface RecoveryPageProps {
  dispatch: AccountDispatch;
  onBack?: () => void;
}
/** Render recovery without revealing whether an email is registered. @param props Identity dispatcher and login navigation. @returns Recovery surface. */
export function RecoveryPage({
  dispatch,
  onBack,
}: RecoveryPageProps): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [complete, setComplete] = useState(false);
  const busy = useRef(false);
  /** Apply one challenge command with save failure feedback. @param command Identity command. @returns Result or null on a storage failure. */
  async function run(command: AccountCommand): Promise<AccountResult | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const result = await dispatch(command);
      if (result.error) setError(result.error);
      else setMessage(result.message ?? '');
      return result;
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể lưu. Vui lòng thử lại.',
      );
      return null;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  /** Request recovery for the entered email. @param event Form submission. @returns Completion. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = await run({ type: 'account.requestRecovery', email });
    if (result && !result.error) setChallengeId(result.challengeId!);
  }
  return (
    <main className="card phase2-auth page">
      <h1>Khôi phục mật khẩu</h1>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {complete ? (
        <button className="primary" onClick={onBack}>
          Về đăng nhập
        </button>
      ) : challengeId ? (
        <OtpForm
          pending={pending}
          onVerify={
            /** Verify and commit a replacement password. @param code Entered OTP. @returns Completion. */ async (
              code,
            ) => {
              if (password !== confirmation) {
                setError('Mật khẩu xác nhận không khớp.');
                return;
              }
              const result = await run({
                type: 'account.resetPassword',
                challengeId,
                code,
                password,
              });
              if (result && !result.error) {
                setComplete(true);
                setPassword('');
                setConfirmation('');
              }
            }
          }
          onResend={
            /** Resend challenge. @returns Completion. */ async () => {
              await run({ type: 'account.resendOtp', challengeId });
            }
          }
          onCancel={
            /** Cancel challenge. @returns No value. */ () => {
              void run({ type: 'account.cancelOtp', challengeId }).then(
                /** Clear a cancelled challenge. @param result Dispatch outcome. @returns No value. */ (
                  result,
                ) => {
                  if (result && !result.error) {
                    setChallengeId('');
                    setPassword('');
                    setConfirmation('');
                  }
                },
              );
            }
          }
        >
          <Field id="recovery-password" label="Mật khẩu mới">
            <input
              id="recovery-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={
                /** Store replacement. @param event Input change. @returns No value. */ (
                  event,
                ) => setPassword(event.target.value)
              }
            />
          </Field>
          <p>Ít nhất 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.</p>
          <Field id="recovery-confirmation" label="Nhập lại mật khẩu">
            <input
              id="recovery-confirmation"
              type="password"
              autoComplete="new-password"
              required
              value={confirmation}
              onChange={
                /** Store confirmation. @param event Input change. @returns No value. */ (
                  event,
                ) => setConfirmation(event.target.value)
              }
            />
          </Field>
        </OtpForm>
      ) : (
        <form className="phase2-form" onSubmit={submit}>
          <Field id="recovery-email" label="Email">
            <input
              id="recovery-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={
                /** Store address. @param event Input change. @returns No value. */ (
                  event,
                ) => setEmail(event.target.value)
              }
            />
          </Field>
          <div className="dialog-actions">
            <button className="secondary" type="button" onClick={onBack}>
              Về đăng nhập
            </button>
            <button className="primary" disabled={pending}>
              Gửi mã xác minh
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
