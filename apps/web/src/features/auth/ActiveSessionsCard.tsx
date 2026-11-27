/** Purpose: Render logged-in device sessions with refresh, individual revocation and bulk sign-out controls. */
import type { JSX } from 'react';
import type { ApiActiveSessionDto } from '../../app/adapters/http/identity-api';
import { apiMode } from '../../app/data/api-client';

const vietnamDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Formats an ISO timestamp into Vietnam date-time (`HH:mm DD/MM/YYYY`).
 * @param iso ISO-8601 timestamp string.
 * @returns Formatted local timestamp string.
 */
function formatSessionTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  return vietnamDateTimeFormatter.format(new Date(parsed));
}

/** Checks whether a device label describes a mobile phone or tablet.
 * @param label Human-readable device label.
 * @returns True when the label represents a mobile/tablet device.
 */
function isMobileDeviceLabel(label: string): boolean {
  return /iPhone|iPad|iOS|Android|Di động|Ứng dụng Pumo/i.test(label);
}

interface ActiveSessionsCardProps {
  sessions: ApiActiveSessionDto[];
  otherSessionsCount: number;
  sessionsLoading: boolean;
  pending: boolean;
  revokingId: string | null;
  onRefresh: () => void;
  onRevokeDevice: (sessionId: string) => void;
  onRevokeOthers: () => void;
}

/** Displays active logged-in devices and actions to revoke individual or other sessions.
 * @param props Active session list, loading flags and revocation handlers.
 * @returns Active sessions card element.
 */
export function ActiveSessionsCard({
  sessions,
  otherSessionsCount,
  sessionsLoading,
  pending,
  revokingId,
  onRefresh,
  onRevokeDevice,
  onRevokeOthers,
}: ActiveSessionsCardProps): JSX.Element {
  return (
    <div className="phase2-card">
      <div className="session-card-header">
        <div>
          <h2>Thiết bị đang đăng nhập</h2>
          <p className="session-card-subtitle">
            {sessionsLoading && sessions.length === 0
              ? 'Đang tải danh sách phiên hoạt động…'
              : `${sessions.length} thiết bị đang có phiên hợp lệ`}
          </p>
        </div>
        <div className="session-header-actions">
          {apiMode && (
            <button
              type="button"
              className="secondary"
              disabled={sessionsLoading || pending}
              onClick={onRefresh}
            >
              Làm mới
            </button>
          )}
          {otherSessionsCount > 0 && (
            <button
              type="button"
              className="secondary"
              disabled={pending || revokingId !== null}
              onClick={onRevokeOthers}
            >
              {revokingId === 'others'
                ? 'Đang đăng xuất…'
                : `Đăng xuất các thiết bị khác (${otherSessionsCount})`}
            </button>
          )}
        </div>
      </div>
      {sessions.length === 0 && !sessionsLoading ? (
        <p className="phase2-empty">Chưa ghi nhận phiên hoạt động nào.</p>
      ) : (
        <ul className="session-device-list">
          {sessions.map(
            /** Renders one active device session row. @param session Active session DTO. @returns List item JSX. */ (
              session,
            ) => {
              const mobile = isMobileDeviceLabel(session.deviceLabel);
              const isRevokingThis = revokingId === session.id;
              return (
                <li
                  key={session.id}
                  className={`session-device-item${session.isCurrent ? ' is-current' : ''}`}
                >
                  <div className="session-device-main">
                    <span className="session-device-icon" aria-hidden="true">
                      {mobile ? (
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect
                            width="14"
                            height="20"
                            x="5"
                            y="2"
                            rx="2"
                            ry="2"
                          />
                          <path d="M12 18h.01" />
                        </svg>
                      ) : (
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect
                            width="18"
                            height="12"
                            x="3"
                            y="4"
                            rx="2"
                            ry="2"
                          />
                          <line x1="2" x2="22" y1="20" y2="20" />
                        </svg>
                      )}
                    </span>
                    <div className="session-device-info">
                      <div className="session-device-title">
                        <span>{session.deviceLabel || 'Trình duyệt Web'}</span>
                        {session.isCurrent && (
                          <span className="session-current-badge">
                            Thiết bị này
                          </span>
                        )}
                      </div>
                      <div className="session-device-meta">
                        Đăng nhập: {formatSessionTime(session.createdAt)} · Hết
                        hạn: {formatSessionTime(session.expiresAt)}
                      </div>
                    </div>
                  </div>
                  {!session.isCurrent && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={pending || revokingId !== null}
                      onClick={
                        /** Revokes this specific device session. @returns No value. */ () =>
                          onRevokeDevice(session.id)
                      }
                    >
                      {isRevokingThis
                        ? 'Đang đăng xuất…'
                        : 'Đăng xuất thiết bị'}
                    </button>
                  )}
                </li>
              );
            },
          )}
        </ul>
      )}
    </div>
  );
}
