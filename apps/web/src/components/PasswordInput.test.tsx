/**
 * Purpose: Verify the password show/hide button.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { PasswordInput } from './PasswordInput';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it(
  'reveals and hides the password without submitting or losing the value',
  /** Verifies the input type, value and button label after each click. @returns No value. */ () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(
      /** Renders the field. @returns No value. */ () =>
        root.render(<PasswordInput id="password" defaultValue="Pumo!2026" />),
    );
    const input = container.querySelector('input')!;
    const button = container.querySelector('button')!;
    expect(button.type).toBe('button');
    expect([input.type, button.getAttribute('aria-label')]).toEqual([
      'password',
      'Hiện ký tự',
    ]);
    act(/** Reveals the password. @returns No value. */ () => button.click());
    expect([input.type, button.getAttribute('aria-label')]).toEqual([
      'text',
      'Ẩn ký tự',
    ]);
    expect(input.value).toBe('Pumo!2026');
    act(
      /** Hides the password again. @returns No value. */ () => button.click(),
    );
    expect(input.type).toBe('password');
    act(/** Unmounts the field. @returns No value. */ () => root.unmount());
    container.remove();
  },
);
