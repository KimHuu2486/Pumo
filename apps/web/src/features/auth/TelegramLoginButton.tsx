/** Purpose: Render the Telegram Login button using a direct oauth.telegram.org popup when enabled by API config or Sandbox mode. */
import { useEffect, useRef, useState, type JSX } from 'react';
import {
  fetchTelegramConfig,
  type ApiTelegramConfigDto,
} from '../../app/adapters/http/identity-api';
import {
  consumePendingTelegramOAuthResult,
  launchTelegramOAuthPopup,
  type TelegramAuthCompletion,
} from '../../app/platform/telegram-oauth';

/** Renders a clean Telegram paper-plane icon badge inside the sign-in button.
 * @returns Inline SVG element.
 */
function TelegramBadgeIcon(): JSX.Element {
  return (
    <svg
      className="telegram-badge-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="12" fill="#229ED9" />
      <path
        d="M17.3 7.1 5.6 11.6c-.8.3-.8.8-.1 1l3 .9 6.9-4.3c.3-.2.6-.1.4.1l-5.6 5-.2 3.1c.3 0 .5-.1.7-.3l1.6-1.6 3.3 2.4c.6.3 1 .2 1.2-.5l2.1-9.9c.2-.8-.3-1.2-1.1-.9Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

/** Renders the Telegram Login button when `Identity:Telegram:BotToken` is configured, or hides cleanly when disabled.
 * @param props Completion callback, error callback, disabled state and optional Sandbox override.
 * @returns Rendered button or null when Telegram Login is disabled.
 */
export function TelegramLoginButton({
  onComplete,
  onError,
  disabled = false,
  sandboxMode = false,
}: {
  onComplete: (completion: TelegramAuthCompletion) => Promise<void>;
  onError?: (message: string) => void;
  disabled?: boolean;
  sandboxMode?: boolean;
}): JSX.Element | null {
  const [config, setConfig] = useState<ApiTelegramConfigDto | null>(
    sandboxMode ? { enabled: true, botId: '0', botUsername: 'PumiBot' } : null,
  );
  const [starting, setStarting] = useState(false);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);

  useEffect(
    /** Keeps latest callbacks without re-fetching Telegram config. @returns No value. */ () => {
      onCompleteRef.current = onComplete;
      onErrorRef.current = onError;
    },
    [onComplete, onError],
  );

  useEffect(
    /** Checks whether Telegram Login is enabled on the API. @returns Cleanup flag cancelling stale updates. */ () => {
      if (sandboxMode) return;
      let cancelled = false;
      fetchTelegramConfig()
        .then(
          /** Enables the button only when server reports active Telegram config. @param next Server config. @returns No value. */ (
            next,
          ) => {
            if (!cancelled) setConfig(next);
          },
        )
        .catch(
          /** Keeps the button hidden silently when the config endpoint is unreachable. @returns No value. */ () => {
            if (!cancelled) setConfig({ enabled: false });
          },
        );
      return /** Cancels pending config updates on unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [sandboxMode],
  );

  useEffect(
    /** Completes a same-tab Telegram redirect fallback persisted by `telegram-callback.js`. @returns Cleanup flag cancelling stale state updates. */ () => {
      if (sandboxMode || !config?.enabled) return;
      const pending = consumePendingTelegramOAuthResult();
      if (!pending) return;
      let cancelled = false;
      void Promise.resolve().then(
        /** Runs pending Telegram completion asynchronously to avoid synchronous setState in effect. @returns Completion. */ async () => {
          if (cancelled) return;
          setStarting(true);
          try {
            await onCompleteRef.current(pending);
          } catch (failure: unknown) {
            if (!cancelled) {
              onErrorRef.current?.(
                failure instanceof Error
                  ? failure.message
                  : 'Chưa thể đăng nhập bằng Telegram.',
              );
            }
          } finally {
            if (!cancelled) setStarting(false);
          }
        },
      );
      return /** Cancels pending callback completion state updates on unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [sandboxMode, config?.enabled],
  );

  /** Starts the Telegram Login popup or emits a Sandbox completion payload.
   * @returns Promise settling when the popup completes or closes.
   */
  async function handleClick(): Promise<void> {
    if (disabled || starting) return;
    if (sandboxMode) {
      setStarting(true);
      try {
        await onCompleteRef.current({
          id: 123456789,
          firstName: 'Người dùng',
          lastName: 'Telegram',
          authDate: Math.floor(Date.now() / 1000),
          hash: 'sandbox-telegram-hash',
        });
      } catch (failure) {
        onErrorRef.current?.(
          failure instanceof Error
            ? failure.message
            : 'Chưa thể đăng nhập bằng Telegram.',
        );
      } finally {
        setStarting(false);
      }
      return;
    }

    if (!config?.botId) return;
    setStarting(true);
    try {
      const completion = await launchTelegramOAuthPopup(config.botId);
      if (completion) {
        await onCompleteRef.current(completion);
      }
    } catch (failure) {
      onErrorRef.current?.(
        failure instanceof Error
          ? failure.message
          : 'Chưa thể đăng nhập bằng Telegram.',
      );
    } finally {
      setStarting(false);
    }
  }

  if (!config?.enabled || (!sandboxMode && !config.botId)) {
    return null;
  }

  return (
    <button
      type="button"
      className="secondary login-telegram"
      disabled={disabled || starting}
      onClick={
        /** Triggers Telegram Login popup. @returns No value. */ () => {
          void handleClick();
        }
      }
    >
      <TelegramBadgeIcon />
      <span>{starting ? 'Đang mở Telegram…' : 'Tiếp tục với Telegram'}</span>
    </button>
  );
}
