/** Purpose: Render a password field with a show/hide button. Input: native input props. Output: input wrapped with its toggle. */
import { useState } from 'react';
import type { InputHTMLAttributes, JSX } from 'react';
import { SvgIcon } from './icons';

/** Render a password input whose characters can be revealed. @param props Native input attributes except `type`. @returns Input and toggle button. */
export function PasswordInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>,
): JSX.Element {
  const [visible, setVisible] = useState(false);
  // The label avoids the words "mật khẩu" so it never matches the field label itself.
  const label = visible ? 'Ẩn ký tự' : 'Hiện ký tự';
  return (
    <div className="password-input">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        aria-label={label}
        aria-controls={props.id}
        title={label}
        onMouseDown={
          /** Keep focus in the field so toggling does not trigger blur validation. @param event Mouse event. @returns No value. */ (
            event,
          ) => event.preventDefault()
        }
        onClick={
          /** Toggle character visibility. @returns No value. */ () =>
            setVisible(!visible)
        }
      >
        <SvgIcon name={visible ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
}
