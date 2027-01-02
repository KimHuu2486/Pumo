/** Purpose: Render shared Telegram and Zalo Pumi Bot pairing cards inside Settings in API and sandbox modes. */
import {
  useContext,
  useEffect,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { apiMode } from '../../app/data/api-client';
import { WorkspaceContext } from '../../app/workspace-context';
import { PairingCommand } from './PairingCommand';

/** Normalized bot pairing status shared by Telegram and Zalo Settings cards. */
export interface BotChannelStatus {
  enabled: boolean;
  linked: boolean;
  botUsername?: string | null;
  displayName?: string | null;
  linkedAt?: string | null;
  lastInteractionAt?: string | null;
  alertsEnabled?: boolean;
}

/** Normalized single-use pairing code payload shared by Telegram and Zalo Settings cards. */
export interface BotChannelPairing {
  code: string;
  expiresAt: string;
  botUsername?: string | null;
  command: string;
  deepLink?: string | null;
}

/** Channel-specific copy, sandbox defaults and API adapter callbacks for BotChannelCard. */
export interface BotChannelConfig {
  accountId: string;
  storageKeyPrefix: string;
  headingId: string;
  heading: string;
  channelName: string;
  sandboxBotUsername: string;
  sandboxCommand: string;
  sandboxDeepLink?: string;
  defaultAlertsEnabled: boolean;
  normalizeDisplayUsername?: (raw: string | null | undefined) => string;
  linkedNote: ReactNode;
  unlinkedDescription: (username: string) => ReactNode;
  alertsLabel: string;
  alertsHint: string;
  alertsBusyCursor: 'not-allowed' | 'wait';
  pairingLead: string;
  deepLinkLabel?: string;
  pairingGap: string;
  clearAlertsOnUnlink: boolean;
  strictSandboxAlertStorage?: boolean;
  errors: {
    generate: string;
    unlink: string;
    alerts: string;
  };
  fetchStatus: (token: string) => Promise<BotChannelStatus>;
  createLinkCode: (token: string) => Promise<BotChannelPairing>;
  unlink: (token: string) => Promise<void>;
  updateAlerts: (token: string, enabled: boolean) => Promise<BotChannelStatus>;
}

/** Renders the shared Pumi messaging bot pairing card inside Settings.
 * @param props Channel configuration and API adapter callbacks.
 * @returns Settings card, or null when the bot integration is disabled.
 */
export function BotChannelCard({
  accountId,
  storageKeyPrefix,
  headingId,
  heading,
  channelName,
  sandboxBotUsername,
  sandboxCommand,
  sandboxDeepLink,
  defaultAlertsEnabled,
  normalizeDisplayUsername,
  linkedNote,
  unlinkedDescription,
  alertsLabel,
  alertsHint,
  alertsBusyCursor,
  pairingLead,
  deepLinkLabel,
  pairingGap,
  clearAlertsOnUnlink,
  strictSandboxAlertStorage = false,
  errors,
  fetchStatus,
  createLinkCode,
  unlink,
  updateAlerts,
}: BotChannelConfig): JSX.Element | null {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const storageKey = `${storageKeyPrefix}${accountId}`;

  const [status, setStatus] = useState<BotChannelStatus | null>(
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
          botUsername: sandboxBotUsername,
          displayName: saved?.displayName ?? null,
          alertsEnabled: defaultAlertsEnabled
            ? (saved?.alertsEnabled ?? true)
            : Boolean(saved?.linked && saved.alertsEnabled),
        };
      } catch {
        return {
          enabled: true,
          linked: false,
          botUsername: sandboxBotUsername,
        };
      }
    },
  );
  const [pairing, setPairing] = useState<BotChannelPairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(
    /** Loads current bot pairing status in API mode. @returns Cancellation cleanup. */ () => {
      if (!apiMode || !token) return;
      let active = true;
      /** Fetches bot status safely, hiding the card on failure. @returns Completion. */
      async function load(): Promise<void> {
        try {
          const next = await fetchStatus(token);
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
    [fetchStatus, token],
  );

  if (!status?.enabled) return null;

  /** Requests a new pairing code in API mode or generates a preview code in sandbox mode.
   * @returns Completion.
   */
  async function handleGenerateCode(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        setPairing(await createLinkCode(token));
      } else {
        setPairing({
          code: 'PUMO7K2M',
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          botUsername: sandboxBotUsername,
          command: sandboxCommand,
          ...(sandboxDeepLink ? { deepLink: sandboxDeepLink } : {}),
        });
      }
    } catch {
      setError(errors.generate);
    } finally {
      setBusy(false);
    }
  }

  /** Unlinks the current bot chat from the signed-in Pumo account.
   * @returns Completion.
   */
  async function handleUnlink(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        await unlink(token);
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
                ...(clearAlertsOnUnlink ? { alertsEnabled: false } : {}),
                displayName: null,
                linkedAt: null,
                lastInteractionAt: null,
              }
            : prev,
      );
    } catch {
      setError(errors.unlink);
    } finally {
      setBusy(false);
    }
  }

  /** Toggles proactive bot alerts for the linked chat.
   * @param enabled Desired alerts state.
   * @returns Completion.
   */
  async function handleToggleAlerts(enabled: boolean): Promise<void> {
    if (!status?.linked || busy) return;
    setBusy(true);
    setError('');
    try {
      if (apiMode) {
        setStatus(await updateAlerts(token, enabled));
      } else {
        const next = { ...status, alertsEnabled: enabled };
        if (strictSandboxAlertStorage) {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } else {
          try {
            localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // Ignore storage error.
          }
        }
        setStatus(next);
      }
    } catch {
      setError(errors.alerts);
    } finally {
      setBusy(false);
    }
  }

  const displayUsername = normalizeDisplayUsername
    ? normalizeDisplayUsername(status.botUsername)
    : (status.botUsername ?? '');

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
        <h2 id={headingId}>{heading}</h2>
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
              ? `Đang kết nối với ${channelName}: ${status.displayName}.`
              : `Đã kết nối với tài khoản ${channelName} của bạn.`}{' '}
            {linkedNote}
          </p>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              cursor: busy ? alertsBusyCursor : 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={status.alertsEnabled ?? defaultAlertsEnabled}
              disabled={busy}
              onChange={
                /** Toggle proactive bot alerts. @param event Checkbox change event. @returns Nothing. */ (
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
                {alertsLabel}
              </span>
              <span className="caption">{alertsHint}</span>
            </span>
          </label>
          <div>
            <button
              type="button"
              className="subtle-button"
              disabled={busy}
              onClick={
                /** Disconnect the linked bot chat. @returns Nothing. */ () =>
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
          <p className="caption">{unlinkedDescription(displayUsername)}</p>
          {pairing ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: pairingGap,
                padding: '0.75rem',
                borderRadius: 'var(--radius-md, 10px)',
                background: 'var(--surface-2, rgba(0, 0, 0, 0.04))',
              }}
            >
              {pairing.deepLink && deepLinkLabel && (
                <div>
                  <a
                    className="primary"
                    href={pairing.deepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ display: 'inline-flex', textDecoration: 'none' }}
                  >
                    {deepLinkLabel}
                  </a>
                </div>
              )}
              <span className="caption">{pairingLead}</span>
              <PairingCommand key={pairing.command} command={pairing.command} />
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
