/** Purpose: Authenticate local Users or Mods and confirm simulated Google identities. Input: session callback and destination. Output: login page. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { errorMessage } from '../../app/workspace-context';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import { GoogleBadgeIcon, GoogleLoginButton } from './GoogleLoginButton';
import { GoogleConfirmationDialog } from './GoogleConfirmationDialog';
import { ZaloLoginButton } from './ZaloLoginButton';
import { TelegramLoginButton } from './TelegramLoginButton';
import { Field } from '../../components/FormField';
import { PasswordInput } from '../../components/PasswordInput';
import { BrandLogo } from '../../components/BrandLogo';
import { PumiMascot } from '../../components/PumiMascot';
interface LoginProps {
  dispatch: AccountDispatch;
  onAuthenticated?: () => void;
  portal?: 'user' | 'mod';
  testTools?: boolean;
  notice?: string;
}
/** Render the Version 2 login screen. @param props Successful login callback. @returns Login screen. */
export function Phase2LoginPage({
  dispatch,
  onAuthenticated,
  portal = 'user',
  testTools = false,
  notice = '',
}: LoginProps): JSX.Element {
  const [googleOpen, setGoogleOpen] = useState(false);
  const [draft, setDraft] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  /** Validate individual credentials without disclosing account existence. @returns Field errors. */
  function validate(): Record<string, string> {
    const result: Record<string, string> = {};
    if (!draft.email.trim()) result.email = 'Vui lòng nhập email';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      result.email = 'Email không đúng định dạng';
    if (!draft.password) result.password = 'Vui lòng nhập mật khẩu';
    return result;
  }
  /** Update a credential draft. @param event Input change. @returns No value. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    const { name, value } = event.target;
    setDraft({ ...draft, [name]: value });
    if (errors[name]) setErrors({ ...errors, [name]: '' });
    setFailure('');
  }
  /** Validate a filled field after blur. @param event Input blur. @returns No value. */
  function blur(event: FocusEvent<HTMLInputElement>): void {
    const name = event.target.name;
    if (
      event.relatedTarget instanceof HTMLButtonElement &&
      event.relatedTarget.type === 'submit'
    )
      return;
    if (event.target.value && !errors[name])
      setErrors({ ...errors, [name]: validate()[name] ?? '' });
  }
  /** Commit the local session and navigate after confirmation. @param event Form submission. @returns Completion of the local login. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy.current) return;
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length) {
      event.currentTarget
        .querySelector<HTMLElement>(`[name="${Object.keys(next)[0]}"]`)
        ?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setFailure('');
    try {
      const result = await dispatch({
        type: 'account.login',
        email: draft.email,
        password: draft.password,
        portal,
      });
      if (result.session) {
        setDraft({ email: draft.email, password: '' });
        onAuthenticated?.();
      } else setFailure(result.error ?? 'Không thể đăng nhập.');
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <main className="login-page">
      <BrandLogo className="login-logo" width={148} height={44} />
      <div className="login-layout">
        <section className="login-welcome">
          <h1>
            Tài chính rõ ràng,
            <br />
            chi tiêu chủ động.
          </h1>

          <PumiMascot
            className="login-mascot"
            label="Pumi, trợ lý tài chính màu xanh"
          />
        </section>
        <section className="login-form-area">
          <form className="login-form" noValidate onSubmit={submit}>
            <h2>{portal === 'mod' ? 'Đăng nhập Mod Portal' : 'Đăng nhập'}</h2>
            <Field label="Email" id="email" error={errors.email}>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                value={draft.email}
                onChange={change}
                onBlur={blur}
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? 'email-error' : undefined}
              />
            </Field>
            <Field label="Mật khẩu" id="password" error={errors.password}>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                value={draft.password}
                onChange={change}
                onBlur={blur}
                aria-invalid={!!errors.password}
                aria-describedby={
                  errors.password ? 'password-error' : undefined
                }
              />
            </Field>
            {notice && !failure && (
              <p className="success-notice" role="status">
                {notice}
              </p>
            )}
            {failure && (
              <p className="error-banner" role="alert">
                {failure}
              </p>
            )}
            <div className="login-actions">
              <button className="primary" type="submit" disabled={pending}>
                {pending ? 'Đang đăng nhập…' : 'Đăng nhập'}
              </button>
              {portal === 'user' && apiMode && (
                <GoogleLoginButton
                  onCredential={
                    /** Submit a verified Google credential to the API gateway. @param credential Google ID token. @returns Completion of Google sign-in. */ async (
                      credential,
                    ) => {
                      if (busy.current) return;
                      busy.current = true;
                      setPending(true);
                      setFailure('');
                      try {
                        const result = await dispatch({
                          type: 'account.google',
                          email: '',
                          outcome: 'confirm',
                          credential,
                        });
                        if (result.error) setFailure(result.error);
                        if (result.session) onAuthenticated?.();
                      } catch (cause) {
                        setFailure(errorMessage(cause));
                      } finally {
                        busy.current = false;
                        setPending(false);
                      }
                    }
                  }
                />
              )}
              {portal === 'user' && !apiMode && (
                <button
                  type="button"
                  className="secondary login-google"
                  disabled={pending}
                  onClick={
                    /** Open the bounded provider confirmation. @returns Nothing. */ () =>
                      setGoogleOpen(true)
                  }
                >
                  <GoogleBadgeIcon />
                  <span>Tiếp tục với Google</span>
                </button>
              )}
              {portal === 'user' && (
                <ZaloLoginButton
                  sandboxMode={!apiMode}
                  disabled={pending}
                  onError={setFailure}
                  onComplete={
                    /** Submit Zalo OAuth v4 PKCE completion data to the active gateway. @param completion OAuth callback parameters. @returns Completion of Zalo sign-in. */ async (
                      completion,
                    ) => {
                      if (busy.current) return;
                      busy.current = true;
                      setPending(true);
                      setFailure('');
                      try {
                        const result = await dispatch({
                          type: 'account.zalo',
                          ...completion,
                        });
                        if (result.error) setFailure(result.error);
                        if (result.session) onAuthenticated?.();
                      } catch (cause) {
                        setFailure(errorMessage(cause));
                      } finally {
                        busy.current = false;
                        setPending(false);
                      }
                    }
                  }
                />
              )}
              {portal === 'user' && (
                <TelegramLoginButton
                  sandboxMode={!apiMode}
                  disabled={pending}
                  onError={setFailure}
                  onComplete={
                    /** Submit signed Telegram Login payload to the active gateway. @param completion Telegram auth_result payload. @returns Completion of Telegram sign-in. */ async (
                      completion,
                    ) => {
                      if (busy.current) return;
                      busy.current = true;
                      setPending(true);
                      setFailure('');
                      try {
                        const result = await dispatch({
                          type: 'account.telegram',
                          ...completion,
                        });
                        if (result.error) setFailure(result.error);
                        if (result.session) onAuthenticated?.();
                      } catch (cause) {
                        setFailure(errorMessage(cause));
                      } finally {
                        busy.current = false;
                        setPending(false);
                      }
                    }
                  }
                />
              )}
            </div>
            {portal === 'user' ? (
              <nav className="login-links" aria-label="Trợ giúp đăng nhập">
                <a href="#/register">Tạo tài khoản</a>
                <a href="#/recover">Quên mật khẩu?</a>
              </nav>
            ) : (
              <nav className="login-links" aria-label="Đổi cổng đăng nhập">
                <a href="#/login">Đăng nhập tài khoản cá nhân</a>
              </nav>
            )}
          </form>
        </section>
      </div>
      {!apiMode && googleOpen && (
        <GoogleConfirmationDialog
          pending={pending}
          testTools={testTools}
          onClose={
            /** Close provider confirmation. @returns No value. */ () =>
              setGoogleOpen(false)
          }
          onChoose={
            /** Apply one simulated provider result. @param email Selected identity. @param outcome Provider outcome. @returns Completion. */ async (
              email,
              outcome,
            ) => {
              if (busy.current) return;
              busy.current = true;
              setPending(true);
              setFailure('');
              try {
                const result = await dispatch({
                  type: 'account.google',
                  email,
                  outcome,
                });
                if (result.error) setFailure(result.error);
                if (result.session) {
                  setGoogleOpen(false);
                  onAuthenticated?.();
                }
              } catch (cause) {
                setFailure(errorMessage(cause));
              } finally {
                busy.current = false;
                setPending(false);
              }
            }
          }
        />
      )}
    </main>
  );
}
