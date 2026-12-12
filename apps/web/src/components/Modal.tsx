/** Purpose: Manage native top-layer modal dialogs and mobile bottom sheets with animated open/close and StrictMode resilience. */
import { useEffect, useEffectEvent, useId, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { isReducedMotion } from '../hooks/useCountUp';

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  variant?: 'center' | 'drawer';
}

/** Open a native modal dialog, delegating focus trap, inert background and Esc to the browser with animated dismiss.
 * @param props Dialog title, body, close callback and optional size/variant.
 * @returns Rendered native dialog element.
 */
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  variant = 'center',
}: ModalProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dismissedRef = useRef(false);
  const closingRef = useRef(false);
  const titleId = useId();
  const handleDismiss = useEffectEvent(onClose);

  /** Run the exit animation (or close immediately under reduced motion) before closing the dialog and notifying the parent.
   * @param dialog Open HTMLDialogElement instance.
   * @param onDone Dismiss callback invoked after closing.
   * @returns Nothing.
   */
  function runAnimatedClose(
    dialog: HTMLDialogElement,
    onDone: () => void,
  ): void {
    if (dismissedRef.current || closingRef.current) return;
    if (isReducedMotion() || !dialog.open) {
      dismissedRef.current = true;
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.returnValue = '';
        dialog.close();
      }
      onDone();
      return;
    }

    closingRef.current = true;
    dialog.classList.add('closing');
    let finished = false;

    /** Finalize closing after animation completes or safety timer elapses. @returns Nothing. */
    function finish(): void {
      if (finished) return;
      finished = true;
      dialog.removeEventListener('animationend', onAnimEnd);
      window.clearTimeout(timer);
      dialog.classList.remove('closing');
      closingRef.current = false;
      dismissedRef.current = true;
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.returnValue = '';
        dialog.close();
      }
      onDone();
    }

    /** Finish closing when the dialog's own exit animation completes. @param event Animation event. @returns Nothing. */
    function onAnimEnd(event: AnimationEvent): void {
      if (event.target === dialog) finish();
    }

    dialog.addEventListener('animationend', onAnimEnd);
    const timer = window.setTimeout(finish, 180);
  }

  const animatedCloseFromEffect = useEffectEvent(
    /** Trigger animated close from effect event listeners. @param dialog Dialog element. @returns Nothing. */ (
      dialog: HTMLDialogElement,
    ): void => {
      runAnimatedClose(dialog, handleDismiss);
    },
  );

  useEffect(
    /** Open the native dialog and wire Escape cancel, native close and backdrop dismiss handlers. @returns Event listener cleanup. */ () => {
      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }

      dismissedRef.current = false;
      closingRef.current = false;
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
        if (!dialog.querySelector('[autofocus]')) {
          dialog.focus({ preventScroll: true });
        }
      }

      /** Intercept Esc cancel so the dialog animates out smoothly. @param event Cancel event. @returns Nothing. */
      function handleCancel(event: Event): void {
        if (!dialog || isReducedMotion()) return;
        event.preventDefault();
        animatedCloseFromEffect(dialog);
      }

      /** Notify parent when the native dialog closes without going through animatedClose. @returns Nothing. */
      function handleNativeClose(): void {
        if (!dialog || dialog.open || dismissedRef.current) {
          return;
        }
        dismissedRef.current = true;
        dialog.returnValue = '';
        handleDismiss();
      }

      dialog.addEventListener('cancel', handleCancel);
      dialog.addEventListener('close', handleNativeClose);

      let pressedBackdrop = false;

      /** Detect clicks strictly outside the dialog box (on its backdrop). @param event Pointer event. @returns True if outside box. */
      const isOutsideBox = (event: PointerEvent): boolean => {
        if (event.clientX === 0 && event.clientY === 0) {
          return false;
        }
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };

      /** Track backdrop pointer down. @param event Pointer event. @returns Nothing. */
      const onPointerDown = (event: PointerEvent): void => {
        pressedBackdrop = event.target === dialog && isOutsideBox(event);
      };

      /** Dismiss dialog when backdrop click completes outside box. @param event Pointer event. @returns Nothing. */
      const onPointerUp = (event: PointerEvent): void => {
        if (pressedBackdrop && event.target === dialog && isOutsideBox(event)) {
          animatedCloseFromEffect(dialog);
        }
        pressedBackdrop = false;
      };

      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);

      return /** Detach modal listeners on unmount. @returns Nothing. */ () => {
        dialog.removeEventListener('cancel', handleCancel);
        dialog.removeEventListener('close', handleNativeClose);
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    },
    [],
  );

  /** Handle explicit close button click with exit animation. @returns Nothing. */
  function requestClose(): void {
    const dialog = dialogRef.current;
    if (dialog) {
      runAnimatedClose(dialog, onClose);
    } else if (!dismissedRef.current) {
      dismissedRef.current = true;
      onClose();
    }
  }

  const classes = [
    'dialog',
    wide ? 'dialog-wide' : '',
    variant === 'drawer' ? 'dialog-drawer' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={classes}
    >
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="icon-button dialog-close"
          aria-label="Đóng"
          onClick={requestClose}
        >
          ×
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
