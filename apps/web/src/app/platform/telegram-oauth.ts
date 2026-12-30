/** Purpose: Launch the Telegram Login popup (oauth.telegram.org/auth) with return_to and tgAuthResult fallback under strict CSP. */

export interface TelegramAuthCompletion {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  authDate: number;
  hash: string;
}

interface TelegramOAuthCallbackPayload {
  type: 'pumo-telegram-oauth';
  result: unknown;
  ts: number;
}

export const TELEGRAM_OAUTH_ORIGIN = 'https://oauth.telegram.org';
export const TELEGRAM_OAUTH_STORAGE_KEY = 'pumo:telegram-oauth-result';
export const TELEGRAM_OAUTH_PENDING_KEY = 'pumo:telegram-oauth-pending';
export const TELEGRAM_OAUTH_CHANNEL = 'pumo-telegram-oauth';
const POPUP_TIMEOUT_MS = 5 * 60 * 1000;

/** Computes the absolute return_to callback URL served by `telegram-callback.html`.
 * @returns Absolute callback URL on the current origin.
 */
export function getTelegramReturnToUrl(): string {
  const baseUrl = import.meta.env.BASE_URL || '/';
  return new URL(
    'telegram-callback.html',
    new URL(baseUrl, window.location.origin),
  ).toString();
}

/** Validates and normalizes a raw Telegram auth result payload.
 * @param raw Candidate object from postMessage, BroadcastChannel or localStorage.
 * @returns Normalized completion payload or null when invalid.
 */
export function normalizeTelegramAuthResult(
  raw: unknown,
): TelegramAuthCompletion | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const idRaw =
    typeof record.id === 'number'
      ? record.id
      : typeof record.id === 'string' && /^\d+$/.test(record.id)
        ? Number(record.id)
        : Number.NaN;
  const authDateRaw =
    typeof record.auth_date === 'number'
      ? record.auth_date
      : typeof record.auth_date === 'string' && /^\d+$/.test(record.auth_date)
        ? Number(record.auth_date)
        : Number.NaN;
  const hash = typeof record.hash === 'string' ? record.hash.trim() : '';

  if (
    !Number.isSafeInteger(idRaw) ||
    idRaw <= 0 ||
    !Number.isSafeInteger(authDateRaw) ||
    authDateRaw <= 0 ||
    !hash
  ) {
    return null;
  }

  return {
    id: idRaw,
    firstName:
      typeof record.first_name === 'string' ? record.first_name : undefined,
    lastName:
      typeof record.last_name === 'string' ? record.last_name : undefined,
    username: typeof record.username === 'string' ? record.username : undefined,
    photoUrl:
      typeof record.photo_url === 'string' ? record.photo_url : undefined,
    authDate: authDateRaw,
    hash,
  };
}

/** Reads and removes a pending Telegram callback result persisted by `telegram-callback.js`.
 * @returns Valid fresh completion payload or null if missing, invalid or expired.
 */
export function consumePendingTelegramOAuthResult(): TelegramAuthCompletion | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(TELEGRAM_OAUTH_STORAGE_KEY);
    if (!raw) return null;
    window.localStorage.removeItem(TELEGRAM_OAUTH_STORAGE_KEY);
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<TelegramOAuthCallbackPayload>;
    if (parsed.type !== 'pumo-telegram-oauth') return null;
    if (
      typeof parsed.ts !== 'number' ||
      Date.now() - parsed.ts > POPUP_TIMEOUT_MS
    ) {
      return null;
    }
    return normalizeTelegramAuthResult(parsed.result);
  } catch {
    return null;
  }
}

/** Opens the centered Telegram OAuth popup and listens across postMessage, BroadcastChannel and localStorage.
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

  try {
    window.sessionStorage.setItem(
      TELEGRAM_OAUTH_PENDING_KEY,
      JSON.stringify({
        mode: window.location.hash.includes('account') ? 'link' : 'login',
        ts: Date.now(),
      }),
    );
  } catch {
    // Ignore storage access restriction.
  }
  try {
    window.localStorage.removeItem(TELEGRAM_OAUTH_STORAGE_KEY);
  } catch {
    // Ignore storage access restriction.
  }

  const width = 550;
  const height = 470;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
  const returnToUrl = getTelegramReturnToUrl();
  const authorizeUrl =
    `${TELEGRAM_OAUTH_ORIGIN}/auth` +
    `?bot_id=${encodeURIComponent(cleanBotId)}` +
    `&origin=${encodeURIComponent(window.location.origin)}` +
    `&request_access=write` +
    `&return_to=${encodeURIComponent(returnToUrl)}`;

  const popup = window.open(
    authorizeUrl,
    'pumo-telegram-oauth',
    `width=${width},height=${height},left=${Math.round(left)},top=${Math.round(top)},status=0,location=0,menubar=0,toolbar=0`,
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
     * Resolves with the Telegram auth payload from any callback channel, null if closed, or rejects on timeout.
     * @param resolve Callback resolving the normalized payload or null.
     * @param reject Callback rejecting when authentication times out.
     * @returns Nothing.
     */
    (resolve, reject) => {
      let settled = false;
      const channel =
        typeof BroadcastChannel !== 'undefined'
          ? new BroadcastChannel(TELEGRAM_OAUTH_CHANNEL)
          : null;

      /** Detaches listeners, BroadcastChannel and timers once the handshake settles. @returns Nothing. */
      function cleanup(): void {
        window.removeEventListener('message', handleMessage);
        window.removeEventListener('storage', handleStorage);
        window.clearInterval(pollTimer);
        window.clearTimeout(timeoutTimer);
        if (channel) {
          channel.onmessage = null;
          channel.close();
        }
      }

      /** Clears persisted handoff keys, acknowledges callback window, closes popup and resolves. @param completion Normalized payload. @returns Nothing. */
      function finish(completion: TelegramAuthCompletion): void {
        if (settled) return;
        settled = true;
        try {
          channel?.postMessage({ type: 'pumo-telegram-oauth-ack' });
        } catch {
          // Ignore ack errors.
        }
        try {
          window.localStorage.removeItem(TELEGRAM_OAUTH_STORAGE_KEY);
          window.sessionStorage.removeItem(TELEGRAM_OAUTH_PENDING_KEY);
        } catch {
          // Ignore cleanup errors.
        }
        cleanup();
        try {
          popup?.close();
        } catch {
          // Ignore cross-origin close restrictions.
        }
        resolve(completion);
      }

      /** Handles cross-origin postMessage events from oauth.telegram.org and same-origin telegram-callback.html. @param event Window message event. @returns Nothing. */
      function handleMessage(event: MessageEvent): void {
        if (settled) return;
        let parsed: unknown = event.data;
        if (typeof parsed === 'string') {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            return;
          }
        }
        if (!parsed || typeof parsed !== 'object') return;

        if (event.origin === TELEGRAM_OAUTH_ORIGIN) {
          const record = parsed as { event?: unknown; result?: unknown };
          if (record.event !== 'auth_result') return;
          const normalized = normalizeTelegramAuthResult(record.result);
          if (normalized) finish(normalized);
          return;
        }

        if (event.origin === window.location.origin) {
          const record = parsed as { type?: unknown; result?: unknown };
          if (record.type !== 'pumo-telegram-oauth') return;
          const normalized = normalizeTelegramAuthResult(record.result);
          if (normalized) finish(normalized);
        }
      }

      /** Handles cross-tab localStorage updates written by telegram-callback.js. @param event Storage event. @returns Nothing. */
      function handleStorage(event: StorageEvent): void {
        if (settled || event.key !== TELEGRAM_OAUTH_STORAGE_KEY) return;
        const pending = consumePendingTelegramOAuthResult();
        if (pending) finish(pending);
      }

      if (channel) {
        channel.onmessage =
          /** Receives Telegram callback payloads via BroadcastChannel. @param event Broadcast event. @returns Nothing. */ (
            event: MessageEvent,
          ) => {
            if (settled) return;
            const record = event.data as { type?: unknown; result?: unknown };
            if (!record || record.type !== 'pumo-telegram-oauth') return;
            const normalized = normalizeTelegramAuthResult(record.result);
            if (normalized) finish(normalized);
          };
      }

      const pollTimer = window.setInterval(
        /** Checks localStorage fallback before resolving null if the user closed the popup. @returns Nothing. */ () => {
          if (settled) return;
          const pending = consumePendingTelegramOAuthResult();
          if (pending) {
            finish(pending);
            return;
          }
          if (popup.closed) {
            settled = true;
            cleanup();
            resolve(null);
          }
        },
        300,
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
      window.addEventListener('storage', handleStorage);
    },
  );
}
