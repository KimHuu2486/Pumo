/** Purpose: Register a User through validated credentials and a one-time-code challenge. */
import { useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import { BrandLogo } from '../../components/BrandLogo';
import { Field } from '../../components/FormField';
import { PasswordInput } from '../../components/PasswordInput';
import { OtpForm } from './OtpForm';
interface RegistrationPageProps {
  dispatch: AccountDispatch;
  onBack?: () => void;
}
/** Render account registration with draft preservation on save failure. @param props Account dispatcher and login navigation. @returns Registration surface. */
export function RegistrationPage({
  dispatch,
  onBack,
}: RegistrationPageProps): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [complete, setComplete] = useState(false);
  const busy = useRef(false);
  /** Serialize one mutation and keep unsaved inputs. @param action Deferred operation. @returns Completion. */
  async function run(action: () => Promise<void>): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể lưu. Vui lòng thử lại.',
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  /** Start the registration challenge. @param event Submission. @returns Completion. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (password !== confirmation) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    await run(
      /** Request account verification. @returns Completion. */ async () => {
        const result = await dispatch({
          type: 'account.register',
          email,
          password,
        });
        if (result.error) {
          setError(result.error);
          return;
        }
        setChallengeId(result.challengeId!);
        setPassword('');
        setConfirmation('');
        setMessage(result.message ?? '');
      },
    );
  }
  return (
    <main className="card phase2-auth page">
      <BrandLogo
        className="brand-logo auth-card-logo"
        width={124}
        height={38}
      />
      <h1>Đăng ký tài khoản</h1>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {complete ? (
        <button className="primary" onClick={onBack}>
          Đến đăng nhập
        </button>
      ) : challengeId ? (
        <OtpForm
          purpose="register"
          pending={pending}
          onVerify={
            /** Verify and finish registration. @param code Entered OTP. @returns Completion. */ async (
              code,
            ) =>
              run(
                /** Apply the pending registration step. @returns Completion. */ async () => {
                  const result = await dispatch({
                    type: 'account.verifyRegistration',
                    challengeId,
                    code,
                  });
                  if (result.error) setError(result.error);
                  else {
                    setComplete(true);
                    setMessage(result.message ?? 'Đăng ký thành công.');
                  }
                },
              )
          }
          onResend={
            /** Request a replacement code. @returns Completion. */ async () =>
              run(
                /** Apply the pending registration step. @returns Completion. */ async () => {
                  const result = await dispatch({
                    type: 'account.resendOtp',
                    challengeId,
                  });
                  if (result.error) setError(result.error);
                  else setMessage(result.message ?? '');
                },
              )
          }
          onCancel={
            /** Cancel an unfinished registration. @returns No value. */ () => {
              void run(
                /** Apply the pending registration step. @returns Completion. */ async () => {
                  const result = await dispatch({
                    type: 'account.cancelOtp',
                    challengeId,
                  });
                  if (result.error) setError(result.error);
                  else {
                    setChallengeId('');
                    setMessage('');
                  }
                },
              );
            }
          }
        />
      ) : (
        <form className="phase2-form" onSubmit={submit}>
          <Field id="register-email" label="Email">
            <input
              id="register-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={
                /** Store draft address. @param event Input change. @returns No value. */ (
                  event,
                ) => setEmail(event.target.value)
              }
            />
          </Field>
          <Field id="register-password" label="Mật khẩu">
            <PasswordInput
              id="register-password"
              required
              autoComplete="new-password"
              value={password}
              onChange={
                /** Store draft secret. @param event Input change. @returns No value. */ (
                  event,
                ) => setPassword(event.target.value)
              }
            />
          </Field>

          <Field id="register-confirmation" label="Nhập lại mật khẩu">
            <PasswordInput
              id="register-confirmation"
              required
              autoComplete="new-password"
              value={confirmation}
              onChange={
                /** Store confirmation. @param event Input change. @returns No value. */ (
                  event,
                ) => setConfirmation(event.target.value)
              }
            />
          </Field>
          <div className="dialog-actions">
            <button className="secondary" type="button" onClick={onBack}>
              Về đăng nhập
            </button>
            <button className="primary" disabled={pending}>
              {pending ? 'Đang gửi…' : 'Gửi mã xác minh'}
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
