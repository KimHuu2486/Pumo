/** Purpose: Render active source, purpose, archived wallet and pending transaction card grids for WalletManager. */
import type { CSSProperties, JSX, RefObject } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getWalletRestoreDaysRemaining,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import {
  sourceTypeLabel,
  walletIcon,
  type Wallet,
  type WalletDialog,
  type WalletSection,
} from './wallet-helpers';

interface WalletCardGridProps {
  ledger: LedgerState;
  section: Exclude<WalletSection, 'transactions'>;
  sources: LedgerSource[];
  purposes: LedgerPurpose[];
  archived: Wallet[];
  waiting: LedgerTransaction[];
  focusedSourceId: string;
  focusedSourceRef: RefObject<HTMLElement | null>;
  pending: boolean;
  onOpenDialog: (
    kind: WalletDialog['kind'],
    wallet?: Wallet,
    transaction?: LedgerTransaction,
  ) => void;
  onTriggerLifecycle: (
    id: string,
    action: 'pause' | 'resume' | 'archive' | 'restore',
  ) => void;
  onSyncSource: (source: LedgerSource) => Promise<void>;
  onRequestUnlink: (
    command: Extract<FinanceCommand, { type: 'unlinkSource' }>,
  ) => void;
}

/** Renders the active tab's card grid (`sources`, `purposes`, `archived`, or `pending`).
 * @param props Ledger snapshot, filtered tab collections and action callbacks.
 * @returns Card grid JSX element.
 */
export function WalletCardGrid({
  ledger,
  section,
  sources,
  purposes,
  archived,
  waiting,
  focusedSourceId,
  focusedSourceRef,
  pending,
  onOpenDialog,
  onTriggerLifecycle,
  onSyncSource,
  onRequestUnlink,
}: WalletCardGridProps): JSX.Element {
  /** Renders one active source wallet card.
   * @param source Source wallet record.
   * @returns Source card JSX element.
   */
  function renderSourceCard(source: LedgerSource): JSX.Element {
    const balance = getLedgerSourceBalance(ledger, source.id);
    const isFocused = source.id === focusedSourceId;
    return (
      <article
        ref={isFocused ? focusedSourceRef : undefined}
        className={`card phase2-wallet wallet-card-clean${isFocused ? ' is-focused-target' : ''}`}
        style={{ '--wallet-color': source.color } as CSSProperties}
        key={source.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: source.color }}>
              <Icon name={walletIcon(source.icon)} />
            </span>
            <div>
              <h2>{source.name}</h2>
              <p className="caption">
                {sourceTypeLabel(source.sourceType)} ·{' '}
                {source.mode === 'linked'
                  ? source.awaitingReconciliation
                    ? 'Chờ đối soát'
                    : 'Đã liên kết'
                  : 'Thủ công'}
              </p>
            </div>
          </div>
          <ActionPopover label={`Tùy chọn ví ${source.name}`}>
            {
              /** Renders source wallet overflow actions. @param closeMenu Popover close callback. @returns Menu list. */ (
                closeMenu,
              ) => (
                <div className="popover-action-list">
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Opens source wallet edit form. @returns No value. */ () => {
                        closeMenu();
                        onOpenDialog('source', source);
                      }
                    }
                  >
                    Sửa thông tin ví
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Opens appearance customization dialog. @returns No value. */ () => {
                        closeMenu();
                        onOpenDialog('customize', source);
                      }
                    }
                  >
                    Đổi biểu tượng & màu sắc
                  </button>
                  <hr className="popover-divider" />
                  <button
                    type="button"
                    className="popover-action-item popover-action-danger"
                    onClick={
                      /** Triggers archive/delete review for this wallet. @returns No value. */ () => {
                        closeMenu();
                        onTriggerLifecycle(source.id, 'archive');
                      }
                    }
                  >
                    Lưu trữ / Xóa ví
                  </button>
                </div>
              )
            }
          </ActionPopover>
        </div>

        <p className="wallet-card-balance">{formatMoney(balance)}</p>

        {source.balanceConfirmedAt && (
          <p className="caption">
            Xác nhận gần nhất:{' '}
            {new Date(source.balanceConfirmedAt).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
            })}
          </p>
        )}

        <div className="wallet-card-footer">
          {source.mode === 'manual' ? (
            <button
              type="button"
              className="secondary compact-button"
              onClick={
                /** Opens bank linking dialog for this manual wallet. @returns No value. */ () =>
                  onOpenDialog('link', source)
              }
            >
              Liên kết tài khoản
            </button>
          ) : (
            <button
              type="button"
              className="secondary compact-button"
              disabled={pending}
              onClick={
                /** Triggers bank synchronization for this linked wallet. @returns No value. */ () =>
                  void onSyncSource(source)
              }
            >
              {apiMode
                ? source.provider === 'sepay'
                  ? 'Đồng bộ SePay'
                  : 'Đồng bộ XePay'
                : 'Đồng bộ mô phỏng'}
            </button>
          )}
          {source.mode === 'linked' && source.linkedAccountId && (
            <button
              type="button"
              className="secondary compact-button"
              disabled={pending || source.awaitingReconciliation}
              title={
                source.awaitingReconciliation
                  ? 'Đồng bộ thành công trước khi ngắt liên kết'
                  : undefined
              }
              onClick={
                /** Opens unlink confirmation preview. @returns No value. */ () =>
                  onRequestUnlink({
                    type: 'unlinkSource',
                    walletId: source.id,
                    accountId: source.linkedAccountId!,
                    balance: source.linkedBalance ?? 0,
                  })
              }
            >
              Ngắt liên kết
            </button>
          )}
          <a
            className="subtle-link"
            href={`#/wallets/transactions?sourceId=${encodeURIComponent(source.id)}`}
          >
            Giao dịch →
          </a>
        </div>
      </article>
    );
  }

  /** Renders one active purpose wallet card.
   * @param purpose Purpose wallet record.
   * @returns Purpose card JSX element.
   */
  function renderPurposeCard(purpose: LedgerPurpose): JSX.Element {
    const budget =
      purpose.kind === 'expense' ? getLedgerBudget(ledger, purpose.id) : null;
    return (
      <article
        className={`card phase2-wallet wallet-card-clean${purpose.active ? '' : ' phase2-wallet--paused'}`}
        style={{ '--wallet-color': purpose.color } as CSSProperties}
        key={purpose.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: purpose.color }}>
              <Icon name={walletIcon(purpose.icon)} />
            </span>
            <div>
              <h2>{purpose.name}</h2>
              <div className="wallet-status">
                <span className="caption">
                  {purpose.kind === 'expense' ? 'Mục đích chi' : 'Mục đích thu'}
                </span>
                <span
                  className={`phase2-badge${purpose.active ? '' : ' phase2-badge--closed'}`}
                >
                  {purpose.active ? 'Đang dùng' : 'Tạm ngưng'}
                </span>
              </div>
            </div>
          </div>

          <ActionPopover label={`Tùy chọn mục đích ${purpose.name}`}>
            {
              /** Renders purpose wallet overflow actions. @param closeMenu Popover close callback. @returns Menu list. */ (
                closeMenu,
              ) => (
                <div className="popover-action-list">
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Opens purpose wallet edit form. @returns No value. */ () => {
                        closeMenu();
                        onOpenDialog('purpose', purpose);
                      }
                    }
                  >
                    Sửa tên mục đích
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Opens appearance customization dialog. @returns No value. */ () => {
                        closeMenu();
                        onOpenDialog('customize', purpose);
                      }
                    }
                  >
                    Đổi biểu tượng & màu sắc
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Toggles pause or resume review for this purpose. @returns No value. */ () => {
                        closeMenu();
                        onTriggerLifecycle(
                          purpose.id,
                          purpose.active ? 'pause' : 'resume',
                        );
                      }
                    }
                  >
                    {purpose.active ? 'Tạm ngưng sử dụng' : 'Kích hoạt lại'}
                  </button>
                  {!apiMode && (
                    <>
                      <hr className="popover-divider" />
                      <button
                        type="button"
                        className="popover-action-item popover-action-danger"
                        onClick={
                          /** Triggers archive/delete review in sandbox mode. @returns No value. */ () => {
                            closeMenu();
                            onTriggerLifecycle(purpose.id, 'archive');
                          }
                        }
                      >
                        Lưu trữ / Xóa ví
                      </button>
                    </>
                  )}
                </div>
              )
            }
          </ActionPopover>
        </div>

        {budget && (
          <div className="purpose-card-budget">
            <div className="budget-usage">
              <span className="caption">Còn lại kỳ này</span>
              <strong>{formatMoney(budget.remaining)}</strong>
            </div>
            <div className="progress">
              <i
                style={{
                  width: `${Math.min((budget.ratio ?? 0) * 100, 100)}%`,
                  background: purpose.color,
                }}
              />
            </div>
          </div>
        )}

        <div className="wallet-card-footer">
          <button
            type="button"
            className="secondary compact-button"
            onClick={
              /** Opens purpose edit form. @returns No value. */ () =>
                onOpenDialog('purpose', purpose)
            }
          >
            Chỉnh sửa
          </button>
          <a
            className="subtle-link"
            href={`#/wallets/transactions?purposeId=${encodeURIComponent(purpose.id)}`}
          >
            Giao dịch →
          </a>
        </div>
      </article>
    );
  }

  /** Renders one archived or deleted wallet card.
   * @param wallet Archived or deleted wallet.
   * @returns Archived card JSX element.
   */
  function renderArchivedCard(wallet: Wallet): JSX.Element {
    const days = getWalletRestoreDaysRemaining(ledger, wallet);
    const recoverable = wallet.status === 'archived' && days > 0;
    return (
      <article className="card phase2-wallet wallet-card-clean" key={wallet.id}>
        <h2>
          {wallet.status === 'deleted' || !recoverable
            ? 'Ví đã xóa'
            : wallet.name}
        </h2>
        <p className="muted">
          {recoverable
            ? `Đang lưu trữ · Còn ${days} ngày để khôi phục`
            : 'Đã hết hạn hoặc đã xóa vĩnh viễn · Lịch sử giao dịch vẫn được giữ'}
        </p>
        {recoverable && (
          <div className="wallet-card-footer">
            <button
              type="button"
              className="secondary"
              onClick={
                /** Opens restore confirmation review. @returns No value. */ () =>
                  onTriggerLifecycle(wallet.id, 'restore')
              }
            >
              Khôi phục ví
            </button>
          </div>
        )}
      </article>
    );
  }

  /** Renders one pending synced transaction awaiting classification.
   * @param transaction Pending transaction row.
   * @returns Pending transaction card JSX element.
   */
  function renderPendingCard(transaction: LedgerTransaction): JSX.Element {
    const source = ledger.sources.find(
      /** Matches the linked source wallet. @param item Source wallet. @returns Match flag. */ (
        item,
      ) => item.id === transaction.sourceId,
    );
    return (
      <article
        className="card phase2-wallet wallet-card-clean"
        key={transaction.id}
      >
        <div className="wallet-card-top">
          <div>
            <span className="phase2-badge phase2-badge--today">
              {transaction.type === 'income'
                ? 'Khoản thu đồng bộ'
                : 'Khoản chi đồng bộ'}
            </span>
            <h2>{transaction.note || 'Biến động đồng bộ'}</h2>
          </div>
          <strong className={`transaction-money ${transaction.type}`}>
            {transaction.type === 'income' ? '+' : '−'}
            {formatMoney(transaction.amount)}
          </strong>
        </div>
        <p className="caption">
          {source?.name ?? 'Ví liên kết'} ·{' '}
          {transaction.occurredAt.slice(0, 10)} · Chưa gán ví mục đích
        </p>
        <div className="wallet-card-footer">
          <button
            type="button"
            className="primary"
            disabled={source?.status !== 'active'}
            onClick={
              /** Opens classification modal for this movement. @returns No value. */ () =>
                onOpenDialog('classify', undefined, transaction)
            }
          >
            Phân loại ngay
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="phase2-grid">
      {section === 'sources' &&
        (sources.length ? (
          sources.map(renderSourceCard)
        ) : (
          <div className="phase2-empty">
            <p>Chưa có ví nguồn nào.</p>
            <button
              type="button"
              className="primary"
              onClick={
                /** Opens first source wallet creation dialog. @returns No value. */ () =>
                  onOpenDialog('source')
              }
            >
              + Tạo ví nguồn đầu tiên
            </button>
          </div>
        ))}
      {section === 'purposes' &&
        (purposes.length ? (
          purposes.map(renderPurposeCard)
        ) : (
          <div className="phase2-empty">
            <p>Chưa có ví mục đích nào.</p>
            <button
              type="button"
              className="primary"
              onClick={
                /** Opens purpose wallet creation dialog. @returns No value. */ () =>
                  onOpenDialog('purpose')
              }
            >
              + Tạo ví mục đích
            </button>
          </div>
        ))}
      {section === 'archived' &&
        (archived.length ? (
          archived.map(renderArchivedCard)
        ) : (
          <div className="phase2-empty">Không có ví lưu trữ.</div>
        ))}
      {section === 'pending' &&
        (waiting.length ? (
          waiting.map(renderPendingCard)
        ) : (
          <div className="phase2-empty">
            Không có giao dịch chờ phân loại. Mọi biến động đồng bộ đã được xử
            lý!
          </div>
        ))}
    </div>
  );
}
