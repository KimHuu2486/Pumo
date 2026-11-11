/** Purpose: Authenticate the public demo account through real form inputs. Input: session callback and destination. Output: login page. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, JSX } from 'react';
import { errorMessage } from '../../app/prototype-context';
import { usePrototype } from '../../app/use-prototype';
import { Field } from '../../components/FormField';
import logo from '../../assets/pumo-logo.svg';
import pumi from '../../assets/pumi-login.png';
interface LoginProps {
  onSuccess: () => void;
}
/** Render the Version 2 login screen. @param props Successful login callback. @returns Login screen. */
export function LoginPage({ onSuccess }: LoginProps): JSX.Element {
  const { login } = usePrototype();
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
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setFailure('');
  }
  /** Validate a filled field after blur. @param event Input blur. @returns No value. */
  function blur(event: FocusEvent<HTMLInputElement>): void {
    const name = event.target.name;
    if (event.target.value || errors[name])
      setErrors({ ...errors, [name]: validate()[name] ?? '' });
  }
  /** Store only the demo marker and navigate after confirmation. @param event Form submission. @returns Completion of the local login. */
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
      await Promise.resolve();
      if (login(draft.email, draft.password)) {
        setDraft({ email: draft.email, password: '' });
        onSuccess();
      } else setFailure('Email hoặc mật khẩu không đúng');
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <main className="login-page">
      <img className="login-logo" src={logo} alt="Pumo" />
      <div className="login-layout">
        <section className="login-welcome">
          <h1>
            Tài chính rõ ràng,
            <br />
            chi tiêu chủ động.
          </h1>
          <p>Cùng Pumi theo dõi tài chính mỗi ngày.</p>
          <img src={pumi} alt="Pumi, trợ lý tài chính màu xanh" />
        </section>
        <section className="login-form-area">
          <form className="login-form" noValidate onSubmit={submit}>
            <h2>Đăng nhập</h2>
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
              <input
                id="password"
                name="password"
                type="password"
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
            {failure && (
              <p className="error-banner" role="alert">
                {failure}
              </p>
            )}
            <button className="primary" type="submit" disabled={pending}>
              {pending ? 'Đang đăng nhập…' : 'Đăng nhập'}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
