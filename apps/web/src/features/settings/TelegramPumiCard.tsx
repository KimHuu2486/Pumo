/** Purpose: Manage Telegram Pumi Bot pairing codes, deep links and link status inside Settings in API and sandbox modes. */
import { useContext, useEffect, useState, type JSX } from 'react';
import {
  createPumiTelegramBotLinkCode,
  fetchPumiTelegramBotStatus,
  unlinkPumiTelegramBot,
  updatePumiTelegramBotAlerts,
  type ApiPumiTelegramBotLinkCodeDto,
  type ApiPumiTelegramBotStatusDto,
} from '../../app/adapters/http/pumi-api';
import { apiMode } from '../../app/data/api-client';
import { WorkspaceContext } from '../../app/workspace-context';

const SANDBOX_STORAGE_KEY_PREFIX = 'pumo.sandbox.telegram-bot.v1.';

/** Renders the Telegram Pumi Bot pairing card inside Settings.
 * @param props Identifier of the current signed-in account.
 * @returns Settings card, or null when the API reports the bot is disabled.
 */
export function TelegramPumiCard({
  accountId,
}: {
  accountId: string;
}): JSX.Element | null {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const storageKey = `${SANDBOX_STORAGE_KEY_PREFIX}${accountId}`;

  const [status, setStatus] = useState<ApiPumiTelegramBotStatusDto | null>(
    /** Initializes status from localStorage in sandbox mode. @returns Initial bot status or null in API mode. */ () => {
      if (apiMode) return null;
      try {
        const saved = JSON.parse(
          localStorage.getItem(storageKey) ?? 'null',
        ) as {
          linked?: boolean;
          displayName?: string | null;
          alertsEnabled?: boolean;
        } | null;
        return {
          enabled: true,
          linked: Boolean(saved?.linked),
          botUsername: 'PumiBot',
          displayName: saved?.displayName ?? null,
          alertsEnabled: saved?.alertsEnabled ?? true,
        };
      } catch {
        return { enabled: true, linked: false, botUsername: 'PumiBot' };
      }
    },
  );
  const [pairing, setPairing] = useState<ApiPumiTelegramBotLinkCodeDto | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(
    /** Loads current Telegram Pumi Bot pairing status in API mode. @returns Cancellation cleanup. */ () => {
      if (!apiMode || !token) return;
      let active = true;
      /** Fetches bot status safely, hiding the card on failure. @returns Completion. */
      async function load(): Promise<void> {
        try {
          const next = await fetchPumiTelegramBotStatus(token);
          if (active) setStatus(next);
        } catch {
          if (active) setStatus({ enabled: false, linked: false });
        }
      }
      void load();
      return /** Stops late state updates after unmount. @returns Nothing. */ () => {
        active = false;
      };
    },
    [token],
  );

  if (!status?.enabled) return null;

  /** Requests a new pairing code in API mode or generates a preview code in sandbox mode.
   * @returns Completion.
   */
  async function handleGenerateCode(): Promise<void> {
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      if (apiMode) {
        const next = await createPumiTelegramBotLinkCode(token);
        setPairing(next);
      } else {
        setPairing({
          code: 'PUMO7K2M',
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          botUsername: 'PumiBot',
          command: '/start PUMO7K2M',
          deepLink: 'https://t.me/PumiBot?start=PUMO7K2M',
        });
      }
    } catch {
      setError('Không thể tạo mã kết nối. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  /** Unlinks the current Telegram chat from the signed-in Pumo account.
   * @returns Completion.
   */
  async function handleUnlink(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        await unlinkPumiTelegramBot(token);
      } else {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // Ignore storage error.
        }
      }
      setPairing(null);
      setStatus(
        /** Clears linked fields locally after unlinking. @param prev Previous status. @returns Updated status. */ (
          prev,
        ) =>
          prev
            ? {
                ...prev,
                linked: false,
                displayName: null,
                linkedAt: null,
                lastInteractionAt: null,
              }
            : prev,
      );
    } catch {
      setError('Không thể ngắt kết nối Telegram. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  /** Toggles proactive Telegram alerts for the linked chat.
   * @param enabled Desired alerts state.
   * @returns Completion.
   */
  async function handleToggleAlerts(enabled: boolean): Promise<void> {
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        const next = await updatePumiTelegramBotAlerts(token, enabled);
        setStatus(next);
      } else {
        setStatus(
          /** Persists sandbox alerts preference locally. @param prev Previous status. @returns Updated status. */ (
            prev,
          ) => {
            if (!prev) return prev;
            const next = { ...prev, alertsEnabled: enabled };
            try {
              localStorage.setItem(storageKey, JSON.stringify(next));
            } catch {
              // Ignore storage error.
            }
            return next;
          },
        );
      }
    } catch {
      setError('Không thể cập nhật cài đặt cảnh báo. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  /** Copies the pairing command to the clipboard when available.
   * @returns Completion.
   */
  async function handleCopy(): Promise<void> {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.command);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const normalizedUsername = status.botUsername?.trim().replace(/^@+/, '');

  return (
    <section className="settings-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
        }}
      >
        <h2 id="telegram-pumi-heading">Trợ lý Pumi trên Telegram</h2>
        {status.linked && (
          <span
            className="caption"
            style={{
              padding: '0.15rem 0.55rem',
              borderRadius: '999px',
              background: 'var(--brand-soft, rgba(0, 88, 59, 0.12))',
              color: 'var(--brand, #00583b)',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            Đã kết nối
          </span>
        )}
      </div>

      {status.linked ? (
        <div
          style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
        >
          <p className="caption">
            {status.displayName
              ? `Đang kết nối với Telegram: ${status.displayName}.`
              : 'Đã kết nối với tài khoản Telegram của bạn.'}{' '}
            Nhắn chi tiêu hoặc bấm nút Lưu/Hủy ngay dưới tin nhắn của Pumi.
          </p>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={status.alertsEnabled ?? true}
              disabled={busy}
              onChange={
                /** Toggle proactive Telegram alerts. @param event Checkbox change event. @returns Nothing. */ (
                  event,
                ) => void handleToggleAlerts(event.target.checked)
              }
              style={{ marginTop: '0.2rem' }}
            />
            <span
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.15rem',
              }}
            >
              <span style={{ fontWeight: 500, fontSize: '0.92rem' }}>
                Nhận cảnh báo tự động qua Telegram
              </span>
              <span className="caption">
                Cảnh báo ngân sách, lịch định kỳ và giao dịch chờ phân loại.
              </span>
            </span>
          </label>
          <div>
            <button
              type="button"
              className="subtle-button"
              disabled={busy}
              onClick={
                /** Disconnect the linked Telegram chat. @returns Nothing. */ () =>
                  void handleUnlink()
              }
            >
              Ngắt kết nối
            </button>
          </div>
        </div>
      ) : (
        <div
          style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
        >
          <p className="caption">
            Ghi chi tiêu nhanh có nút bấm Lưu/Hủy trực tiếp trên Telegram
            {normalizedUsername ? ` (@${normalizedUsername})` : ''}.
          </p>
          {pairing ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
                padding: '0.75rem',
                borderRadius: 'var(--radius-md, 10px)',
                background: 'var(--surface-2, rgba(0, 0, 0, 0.04))',
              }}
            >
              {pairing.deepLink && (
                <div>
                  <a
                    className="primary"
                    href={pairing.deepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ display: 'inline-flex', textDecoration: 'none' }}
                  >
                    Mở Telegram để kết nối
                  </a>
                </div>
              )}
              <span className="caption">Hoặc gửi lệnh sau vào bot:</span>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                <code
                  style={{
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                  }}
                >
                  {pairing.command}
                </code>
                <button
                  type="button"
                  className="subtle-button"
                  onClick={
                    /** Copy pairing command. @returns Nothing. */ () =>
                      void handleCopy()
                  }
                >
                  {copied ? 'Đã sao chép' : 'Sao chép'}
                </button>
              </div>
              <span className="caption">
                Mã có hiệu lực trong 10 phút và chỉ dùng một lần.
              </span>
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="subtle-button"
              disabled={busy}
              onClick={
                /** Generate a new pairing code. @returns Nothing. */ () =>
                  void handleGenerateCode()
              }
            >
              {pairing ? 'Tạo mã mới' : 'Tạo mã kết nối'}
            </button>
            {!apiMode && pairing && (
              <button
                type="button"
                className="subtle-button"
                onClick={
                  /** Simulate linked state in sandbox preview. @returns Nothing. */ () => {
                    try {
                      localStorage.setItem(
                        storageKey,
                        JSON.stringify({
                          linked: true,
                          displayName: 'Thức (Xem thử)',
                        }),
                      );
                    } catch {
                      // Ignore storage error.
                    }
                    setPairing(null);
                    setStatus(
                      /** Marks preview status as linked in sandbox mode. @param prev Previous status. @returns Updated status. */ (
                        prev,
                      ) =>
                        prev
                          ? {
                              ...prev,
                              linked: true,
                              displayName: 'Thức (Xem thử)',
                            }
                          : prev,
                    );
                  }
                }
              >
                Giả lập đã kết nối
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="caption" role="alert" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}
    </section>
  );
}
