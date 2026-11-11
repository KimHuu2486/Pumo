/** Purpose: Manage modal keyboard focus and cancellation. Input: modal props. Output: contained dialog. */
import { useEffect, useEffectEvent, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}
/** Trap focus within a dialog and restore the trigger on close. @param props Dialog content and cancellation callback. @returns Modal surface. */
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: ModalProps): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);
  useEffect(
    /** Focus the dialog and register keyboard containment. @returns Focus and listener cleanup. */ () => {
      const trigger =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const dialog = dialogRef.current;
      dialog
        ?.querySelector<HTMLElement>('input, select, button, [tabindex="0"]')
        ?.focus();
      /** Handle cancel and cyclic keyboard navigation. @param event Browser keyboard input. @returns No value. */
      function handleKey(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
        if (event.key !== 'Tab' || !dialog) return;
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
          ),
        );
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
      const previous = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      document.addEventListener('keydown', handleKey);
      return /** Restore keyboard and document state. @returns No value. */ () => {
        document.removeEventListener('keydown', handleKey);
        document.body.style.overflow = previous;
        trigger?.focus();
      };
    },
    [],
  );
  return (
    <div className="overlay">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        className={`dialog ${wide ? 'dialog-wide' : ''}`}
      >
        <div className="dialog-heading">
          <h2 id="dialog-title">{title}</h2>
          <button className="icon-button" aria-label="Đóng" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
