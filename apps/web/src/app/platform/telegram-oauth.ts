/** Purpose: Launch the Telegram Login popup (oauth.telegram.org/auth) without third-party scripts or CSP weakening. */

export interface TelegramAuthCompletion {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  authDate: number;
  hash: string;
}

const TELEGRAM_OAUTH_ORIGIN = 'https://oauth.telegram.org';
const POPUP_TIMEOUT_MS = 5 * 60 * 1000;

/** Opens the centered Telegram OAuth popup and resolves with the signed auth_result payload.
 * @param botId Numeric public Telegram bot ID returned by `/api/v1/identity/telegram/config`.
 * @returns Verified-shape Telegram auth completion data or null when the user cancels.
 */
export function launchTelegramOAuthPopup(
  botId: string,
): Promise<TelegramAuthCompletion | null> {
  const cleanBotId = botId.trim();
  if (!/^\d+$/.test(cleanBotId)) {
    return Promise.reject(new Error('Cấu hình bot Telegram không hợp lệ.'));
  }

  const width = 550;
  const height = 470;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
  const authorizeUrl =
    `${TELEGRAM_OAUTH_ORIGIN}/auth` +
    `?bot_id=${encodeURIComponent(cleanBotId)}` +
    `&origin=${encodeURIComponent(window.location.origin)}` +
    `&embed=1&request_access=write`;

  const popup = window.open(
    authorizeUrl,
    'pumo-telegram-oauth',
    `width=${width},height=${height},left=${Math.round(left)},top=${Math.round(top)},popup=yes`,
  );
  if (!popup) {
    return Promise.reject(
      new Error(
        'Trình duyệt đang chặn cửa sổ bật lên. Vui lòng cho phép popup để đăng nhập Telegram.',
      ),
    );
  }

  return new Promise<TelegramAuthCompletion | null>(
    /**
     * Resolves with the Telegram auth payload from postMessage, null if closed, or rejects on timeout.
     * @param resolve Callback resolving the verified message payload or null.
     * @param reject Callback rejecting when authentication times out.
     * @returns Nothing.
     */
    (resolve, reject) => {
      let settled = false;

      /** Detaches listeners/timers and settles the promise exactly once. @returns Nothing. */
      function cleanup(): void {
        window.removeEventListener('message', handleMessage);
        window.clearInterval(pollTimer);
        window.clearTimeout(timeoutTimer);
      }

      /** Handles cross-origin postMessage events strictly from oauth.telegram.org. @param event Window message event. @returns Nothing. */
      function handleMessage(event: MessageEvent): void {
        if (settled || event.origin !== TELEGRAM_OAUTH_ORIGIN) return;
        let parsed: unknown = event.data;
        if (typeof parsed === 'string') {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            return;
          }
        }
        if (!parsed || typeof parsed !== 'object') return;
        const record = parsed as { event?: unknown; result?: unknown };
        if (record.event !== 'auth_result') return;
        const result = record.result as Record<string, unknown> | undefined;
        if (
          !result ||
          typeof result.id !== 'number' ||
          typeof result.auth_date !== 'number' ||
          typeof result.hash !== 'string'
        ) {
          return;
        }

        settled = true;
        cleanup();
        try {
          popup?.close();
        } catch {
          // Ignore cross-origin close restrictions.
        }
        resolve({
          id: result.id,
          firstName:
            typeof result.first_name === 'string'
              ? result.first_name
              : undefined,
          lastName:
            typeof result.last_name === 'string' ? result.last_name : undefined,
          username:
            typeof result.username === 'string' ? result.username : undefined,
          photoUrl:
            typeof result.photo_url === 'string' ? result.photo_url : undefined,
          authDate: result.auth_date,
          hash: result.hash,
        });
      }

      const pollTimer = window.setInterval(
        /** Resolves with null if the user closes the popup before finishing. @returns Nothing. */ () => {
          if (!settled && popup.closed) {
            settled = true;
            cleanup();
            resolve(null);
          }
        },
        400,
      );

      const timeoutTimer = window.setTimeout(
        /** Fails cleanly if the popup remains open past the auth window. @returns Nothing. */ () => {
          if (!settled) {
            settled = true;
            cleanup();
            try {
              popup.close();
            } catch {
              // Ignore cross-origin close restrictions.
            }
            reject(
              new Error(
                'Phiên đăng nhập Telegram đã hết hạn. Vui lòng thử lại.',
              ),
            );
          }
        },
        POPUP_TIMEOUT_MS,
      );

      window.addEventListener('message', handleMessage);
    },
  );
}
