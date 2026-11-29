/** Purpose: Render a shared slide-up bottom toast with optional action (e.g. Undo) and auto-dismiss support. */
import { useEffect, type JSX } from 'react';
import { Icon } from './Button';

interface ToastProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
  durationMs?: number;
}

/** Render an accessible bottom toast notification with optional action button.
 * @param props Toast text, optional action label/handler, dismiss callback and auto-hide timeout.
 * @returns Rendered toast element.
 */
export function Toast({
  message,
  actionLabel,
  onAction,
  onDismiss,
  durationMs = 6000,
}: ToastProps): JSX.Element {
  useEffect(
    /** Auto-dismiss toast after durationMs unless cleared earlier. @returns Timer cleanup. */ () => {
      if (durationMs <= 0) return;
      const timer = window.setTimeout(onDismiss, durationMs);
      return /** Clear toast timer. @returns Nothing. */ () =>
        window.clearTimeout(timer);
    },
    [durationMs, onDismiss],
  );

  return (
    <div className="pumo-toast" role="status" aria-live="polite">
      <span className="pumo-toast-message">{message}</span>
      {actionLabel && onAction && (
        <button
          type="button"
          className="pumo-toast-action"
          onClick={
            /** Run toast action and close toast. @returns Nothing. */ () => {
              onAction();
              onDismiss();
            }
          }
        >
          {actionLabel}
        </button>
      )}
      <button
        type="button"
        className="pumo-toast-close"
        aria-label="Đóng thông báo"
        onClick={onDismiss}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}
