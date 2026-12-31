/** Purpose: Keep wallet balances visible while disclosing controls and history on demand. */
import {
  useId,
  useState,
  type ReactNode,
  type ReactElement,
  type CSSProperties,
  type RefObject,
} from 'react';
import { formatMoney } from '../../app/domain/money';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { walletIcon } from './wallet-helpers';
import type { Wallet } from './wallet-types';

import { bankLogo, bankInitials } from './bank-logo';
const artwork = import.meta.glob<string>(
  '../../assets/wallet-logos/*.{png,ico}',
  { eager: true, query: '?url', import: 'default' },
);

interface WalletRowProps {
  wallet: Wallet;
  color: string;
  amount?: number;
  label?: string;
  subtitle?: string;
  tone?: 'warning' | 'negative' | 'positive';
  focused?: boolean;
  focusRef?: RefObject<HTMLElement | null>;
  onEdit: () => void;
  onCustomize: () => void;
  menu: (close: () => void) => ReactNode;
  children: ReactNode;
}

/** Toggle one wallet without closing other rows or clearing a pending form.
 * @param props Wallet identity, amount, actions and detail content.
 * @returns A row that also opens on a direct link to its wallet.
 */
export function WalletRow({
  wallet,
  color,
  amount,
  label,
  subtitle,
  tone,
  focused = false,
  focusRef,
  onEdit,
  onCustomize,
  menu,
  children,
}: WalletRowProps): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(focused);
  const logo = bankLogo(wallet);
  const image = logo && artwork[`../../assets/wallet-logos/${logo}`];
  const [failedLogo, setFailedLogo] = useState<string>();
  const paused = wallet.kind !== 'manual' && !wallet.active;
  return (
    <article
      ref={focusRef}
      className={`card phase2-wallet wallet-card-clean${paused ? ' phase2-wallet--paused' : ''}${focused ? ' is-focused-target' : ''}`}
      style={{ '--wallet-color': color } as CSSProperties}
    >
      <div className="wallet-summary-line">
        <h3 className="wallet-row-heading" aria-label={wallet.name}>
          <button
            type="button"
            className="wallet-row-toggle"
            aria-expanded={open}
            aria-controls={id}
            aria-label={`Chi tiết ví ${wallet.name}`}
            aria-describedby={id + '-info'}
            onClick={
              /** Keep expanded content above the mobile navigation bar. @param event Toggle activation. @returns Nothing. */ (
                event,
              ) => {
                const row = event.currentTarget.closest('article');
                setOpen(!open);
                if (
                  !open &&
                  row &&
                  window.matchMedia?.('(max-width: 767px)').matches
                )
                  requestAnimationFrame(
                    /** Scroll only when content extends below the screen. @returns Nothing. */ () => {
                      if (
                        row.isConnected &&
                        row.getBoundingClientRect().bottom >
                          window.innerHeight - 88
                      )
                        row.scrollIntoView({ block: 'nearest' });
                    },
                  );
              }
            }
          >
            <span className="wallet-icon-pill">
              {image && logo !== failedLogo ? (
                <img
                  className="wallet-bank-logo"
                  alt=""
                  src={image}
                  data-logo={logo}
                  onError={
                    /** Restore standard bank icon if unavailable. @returns Nothing. */ () =>
                      setFailedLogo(logo)
                  }
                />
              ) : logo ? (
                <span className="wallet-initials" aria-hidden="true">
                  {bankInitials(logo)}
                </span>
              ) : (
                <Icon name={walletIcon(wallet.icon)} />
              )}
            </span>
            <span
              className="wallet-row-text"
              id={id + '-info'}
              data-tone={tone}
            >
              <span className="wallet-row-name">{wallet.name}</span>
              {amount !== undefined && (
                <span className="wallet-card-balance">
                  {formatMoney(amount)}
                </span>
              )}
              {subtitle && (
                <span className="wallet-row-subtitle">{subtitle}</span>
              )}
              {label && <span className="wallet-row-label">{label}</span>}
            </span>
            <Icon name="down" className="wallet-chevron" />
          </button>
        </h3>
        {open && (
          <ActionPopover
            label={
              wallet.kind === 'manual'
                ? `Tùy chọn ví ${wallet.name}`
                : `Tùy chọn mục đích ${wallet.name}`
            }
            closeOnKey={String(open)}
          >
            {
              /** Collect secondary actions in a single menu. @param close Dismiss the popover. @returns Wallet actions. */
              (close) => (
                <div className="popover-action-list">
                  <button
                    className="popover-action-item"
                    type="button"
                    onClick={
                      /** Open wallet settings. @returns Nothing. */ () => {
                        close();
                        onEdit();
                      }
                    }
                  >
                    <Icon name="pencil" />
                    Sửa ví
                  </button>
                  <button
                    className="popover-action-item"
                    type="button"
                    onClick={
                      /** Show wallet appearance. @returns Nothing. */ () => {
                        close();
                        onCustomize();
                      }
                    }
                  >
                    <Icon name="sliders" />
                    Đổi biểu tượng & màu sắc
                  </button>
                  {menu(close)}
                </div>
              )
            }
          </ActionPopover>
        )}
      </div>
      <div className="wallet-row-panel" id={id} hidden={!open}>
        {children}
      </div>
    </article>
  );
}

/** Control visibility of a whole list without losing individual disclosure states.
 * @param props List title and keyed wallet rows.
 * @returns A group of wallets, initially showing all the collapsed rows.
 */
export function WalletGroup({
  actions,
  title,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactElement[];
}): ReactElement {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section className="wallet-group">
      <div className="wallet-list-head">
        <h2 className="wallet-group-title">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={
              /** Toggle the group. @returns Nothing. */ () => setOpen(!open)
            }
          >
            {title}
            <span className="wallet-group-count">({children.length})</span>
            <span className="wallet-group-action">
              {open ? 'Thu gọn' : 'Mở rộng'}
              <Icon name={open ? 'up' : 'down'} />
            </span>
          </button>
        </h2>
        {actions}
      </div>
      <div className="phase2-grid wallet-collection" id={id} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
