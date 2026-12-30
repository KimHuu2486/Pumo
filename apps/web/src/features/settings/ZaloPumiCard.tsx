/** Purpose: Manage Zalo Pumi Bot pairing codes and link status inside Settings in API and sandbox modes. */
import { useContext, useEffect, useState, type JSX } from 'react';
import {
  createPumiZaloBotLinkCode,
  fetchPumiZaloBotStatus,
  unlinkPumiZaloBot,
  updatePumiZaloBotAlerts,
  type ApiPumiZaloBotLinkCodeDto,
  type ApiPumiZaloBotStatusDto,
} from '../../app/adapters/http/pumi-api';
import { apiMode } from '../../app/data/api-client';
import { WorkspaceContext } from '../../app/workspace-context';

const SANDBOX_STORAGE_KEY_PREFIX = 'pumo.sandbox.zalo-bot.v1.';

/** Renders the Zalo Pumi Bot pairing card inside Settings.
 * @param props Identifier of the current signed-in account.
 * @returns Settings card, or null when the API reports the bot is disabled.
 */
export function ZaloPumiCard({
  accountId,
}: {
  accountId: string;
}): JSX.Element | null {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const storageKey = `${SANDBOX_STORAGE_KEY_PREFIX}${accountId}`;

  const [status, setStatus] = useState<ApiPumiZaloBotStatusDto | null>(
    /** Initializes status from localStorage in sandbox mode. @returns Initial bot status or null in API mode. */ () => {
      if (apiMode) return null;
      try {
        const saved = JSON.parse(
          localStorage.getItem(storageKey) ?? 'null',
        ) as {
          linked?: boolean;
          alertsEnabled?: boolean;
          displayName?: string | null;
        } | null;
        return {
          enabled: true,
          linked: Boolean(saved?.linked),
          alertsEnabled: Boolean(saved?.linked && saved.alertsEnabled),
          botUsername: '@PumiBot',
          displayName: saved?.displayName ?? null,
        };
      } catch {
        return { enabled: true, linked: false, botUsername: '@PumiBot' };
      }
    },
  );
  const [pairing, setPairing] = useState<ApiPumiZaloBotLinkCodeDto | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(
    /** Loads current Zalo Pumi Bot pairing status in API mode. @returns Cancellation cleanup. */ () => {
      if (!apiMode || !token) return;
      let active = true;
      /** Fetches bot status safely, hiding the card on failure. @returns Completion. */
      async function load(): Promise<void> {
        try {
          const next = await fetchPumiZaloBotStatus(token);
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
        const next = await createPumiZaloBotLinkCode(token);
        setPairing(next);
      } else {
        setPairing({
          code: 'PUMO7K2M',
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          botUsername: '@PumiBot',
          command: '/ketnoi PUMO7K2M',
        });
      }
    } catch {
      setError('Không thể tạo mã kết nối. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  /** Unlinks the current Zalo chat from the signed-in Pumo account.
   * @returns Completion.
   */
  async function handleUnlink(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        await unlinkPumiZaloBot(token);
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
                alertsEnabled: false,
                displayName: null,
                linkedAt: null,
                lastInteractionAt: null,
              }
            : prev,
      );
    } catch {
      setError('Không thể ngắt kết nối Zalo. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  /** Updates the linked chat only after the preference is saved.
   * @param enabled Whether Zalo may receive notifications.
   * @returns Completion.
   */
  async function handleToggleAlerts(enabled: boolean): Promise<void> {
    if (!status?.linked || busy) return;
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        setStatus(await updatePumiZaloBotAlerts(token, enabled));
      } else {
        const next = { ...status, alertsEnabled: enabled };
        localStorage.setItem(storageKey, JSON.stringify(next));
        setStatus(next);
      }
    } catch {
      setError('Chưa lưu được tùy chọn cảnh báo Zalo. Vui lòng thử lại.');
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
        <h2 id="zalo-pumi-heading">Trợ lý Pumi trên Zalo</h2>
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
              ? `Đang kết nối với Zalo: ${status.displayName}.`
              : 'Đã kết nối với tài khoản Zalo của bạn.'}{' '}
            Gửi <code>/sodu</code> để xem số dư ví hoặc <code>/ngansach</code>{' '}
            để xem ngân sách kỳ này. Hai lệnh này không tính vào lượt hỏi Pumi.
          </p>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              cursor: busy ? 'wait' : 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={status.alertsEnabled ?? false}
              disabled={busy}
              onChange={
                /** Saves the Zalo alert preference. @param event Checkbox change. @returns Nothing. */ (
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
                Nhận cảnh báo tự động qua Zalo
              </span>
              <span className="caption">
                {apiMode
                  ? 'Pumi sẽ gửi thông báo vào cuộc trò chuyện này, kể cả thông tin về số tiền, ngân sách và lịch thanh toán.'
                  : 'Chế độ xem thử chỉ lưu tùy chọn trên thiết bị này.'}
              </span>
            </span>
          </label>
          <div>
            <button
              type="button"
              className="subtle-button"
              disabled={busy}
              onClick={
                /** Disconnect the linked Zalo chat. @returns Nothing. */ () =>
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
            Ghi chi tiêu nhanh và hỏi Pumi trực tiếp trên Zalo
            {status.botUsername ? ` (${status.botUsername})` : ''}.
          </p>
          {pairing ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                padding: '0.75rem',
                borderRadius: 'var(--radius-md, 10px)',
                background: 'var(--surface-2, rgba(0, 0, 0, 0.04))',
              }}
            >
              <span className="caption">Gửi tin nhắn sau vào bot Zalo:</span>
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
