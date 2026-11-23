/** Purpose: Manage native top-layer modal dialogs with safe backdrop light-dismiss and StrictMode resilience. */
import { useEffect, useEffectEvent, useId, useRef } from 'react';
import type { JSX, ReactNode } from 'react';

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  variant?: 'center' | 'drawer';
}

/** Open a native modal dialog, delegating focus trap, inert background and Esc to the browser.
 * @returns Rendered interface.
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
  const titleId = useId();
  const handleDismiss = useEffectEvent(onClose);

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }

      dismissedRef.current = false;
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }

      /** Handles native close.
       * @returns No value.
       */
      function handleNativeClose(): void {
        if (!dialog || dialog.open || dismissedRef.current) {
          return;
        }
        dismissedRef.current = true;
        dialog.returnValue = '';
        handleDismiss();
      }

      dialog.addEventListener('close', handleNativeClose);

      let pressedBackdrop = false;
      /** Handles is outside box for the current view.
       * @param event Event dispatched by the current control.
       * @returns Whether the condition holds.
       */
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
      /** Handles on pointer down for the current view.
       * @param event Event dispatched by the current control.
       * @returns No value.
       */
      const onPointerDown = (event: PointerEvent): void => {
        pressedBackdrop = event.target === dialog && isOutsideBox(event);
      };
      /** Handles on pointer up for the current view.
       * @param event Event dispatched by the current control.
       * @returns No value.
       */
      const onPointerUp = (event: PointerEvent): void => {
        if (pressedBackdrop && event.target === dialog && isOutsideBox(event)) {
          dialog.close();
        }
        pressedBackdrop = false;
      };

      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);

      return /** Runs the callback for the current operation. @returns No value. */ () => {
        dialog.removeEventListener('close', handleNativeClose);
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    },
    [],
  );

  /** Handles request close for the current view.
   * @returns No value.
   */
  function requestClose(): void {
    if (dismissedRef.current) {
      return;
    }
    dismissedRef.current = true;
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === 'function') {
      dialog.returnValue = '';
      dialog.close();
    }
    onClose();
  }

  const classes = [
    'dialog',
    wide ? 'dialog-wide' : '',
    variant === 'drawer' ? 'dialog-drawer' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={classes}>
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
