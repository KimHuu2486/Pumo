/** Purpose: Reset an existing or Google-only account password through the same bounded OTP flow. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { BrandLogo } from '../../components/BrandLogo';
import { Field } from '../../components/FormField';
import { PasswordInput } from '../../components/PasswordInput';
import { OtpForm } from './OtpForm';
interface RecoveryPageProps {
  dispatch: AccountDispatch;
  accountEmail?: string;
  onPasswordSet?: () => void;
  onBack?: () => void;
}
/** Render recovery without revealing whether an email is registered. @param props Identity dispatcher, signed-in account email and navigation callbacks. @returns Recovery surface. */
export function RecoveryPage({
  dispatch,
  accountEmail,
  onPasswordSet,
  onBack,
}: RecoveryPageProps): JSX.Element {
  // A signed-in account always recovers its own address; captured once because the session is cleared after the reset.
  const [lockedEmail] = useState(accountEmail ?? '');
  const [email, setEmail] = useState(lockedEmail);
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
  /** Request recovery for the entered email. @returns Completion. */
  async function requestCode(): Promise<void> {
    const result = await run({ type: 'account.requestRecovery', email });
    if (result && !result.error) setChallengeId(result.challengeId!);
  }
  /** Submit the recovery form. @param event Form submission. @returns Completion. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await requestCode();
  }
  const autoRequested = useRef(false);
  useEffect(
    /** Send the code once for a signed-in account; the ref keeps StrictMode from sending twice. @returns No value. */ () => {
      if (!lockedEmail || autoRequested.current) return;
      autoRequested.current = true;
      void requestCode();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on entry
    [],
  );
  return (
    <main className="card phase2-auth page">
      <BrandLogo
        className="brand-logo auth-card-logo"
        width={124}
        height={38}
      />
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
          purpose="reset"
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
                setPassword('');
                setConfirmation('');
                if (lockedEmail && onPasswordSet) onPasswordSet();
                else setComplete(true);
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
                    if (lockedEmail && onBack) onBack();
                  }
                },
              );
            }
          }
        >
          <Field id="recovery-password" label="Mật khẩu mới">
            <PasswordInput
              id="recovery-password"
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

          <Field id="recovery-confirmation" label="Nhập lại mật khẩu">
            <PasswordInput
              id="recovery-confirmation"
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
              readOnly={!!lockedEmail}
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
              {lockedEmail ? 'Quay lại' : 'Về đăng nhập'}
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
