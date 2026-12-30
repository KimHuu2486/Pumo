/** Purpose: Show the chart or diagram that the backend attached to a Pumi answer, with a table of the same figures. */
import type { CSSProperties, JSX, ReactNode } from 'react';
import type {
  ApiPumiVisualDto,
  ApiPumiVisualItemDto,
} from '../../app/adapters/http/pumi-api';
import { displayColor } from '../../app/domain/palette';
import type { LedgerState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { walletIcon } from '../wallets/wallet-helpers';
import {
  PumiColumns,
  PumiFlow,
  PumiProjection,
  type PumiChartProps,
} from './PumiVisualCharts';
import { budgetState, fullFigure, goalState } from './pumi-visual-scale';

interface PartProps extends PumiChartProps {
  iconOf: (walletId?: string | null) => string | undefined;
}

/** Shows the icon the user chose for a wallet.
 * @param props Icon name and colour.
 * @returns Icon tile, or null when the wallet has none.
 */
function WalletMark({
  icon,
  color,
}: {
  icon?: string;
  color?: string;
}): JSX.Element | null {
  return icon ? (
    <span className="pumi-visual-icon" style={{ color }} aria-hidden="true">
      <Icon name={icon} />
    </span>
  ) : null;
}

/** Sizes a bar.
 * @param value Bar value.
 * @param max Value of a full bar.
 * @param color Optional bar colour.
 * @returns Inline style.
 */
function barStyle(value: number, max: number, color?: string): CSSProperties {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return { width: `${width}%`, ...(color ? { background: color } : {}) };
}

/** Ranks wallets or purposes by one figure.
 * @param props Visual of kind bars and wallet appearance.
 * @returns List of labelled bars.
 */
function Bars({ visual, colorOf, iconOf }: PartProps): JSX.Element {
  const max = Math.max(
    ...visual.items.map(
      /** Reads one length. @param item Bar. @returns Value. */ (item) =>
        item.value,
    ),
  );
  return (
    <ul className="pumi-visual-rows">
      {visual.items.map(
        /** Draws one bar. @param item Bar. @returns Row. */ (item) => (
          <li key={item.label}>
            <WalletMark
              icon={iconOf(item.walletId)}
              color={colorOf(item.walletId)}
            />
            <span className="pumi-visual-label">{item.label}</span>
            <strong>{fullFigure(item.value, visual.unit)}</strong>
            <span className="pumi-visual-track" aria-hidden="true">
              <i style={barStyle(item.value, max, colorOf(item.walletId))} />
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

/** Compares spending with the budget of each purpose, or savings with the target of each goal.
 * @param props Visual of kind budget or goal and wallet appearance.
 * @returns List of budget gauges.
 */
function BudgetBars({ visual, colorOf, iconOf }: PartProps): JSX.Element {
  return (
    <ul className="pumi-visual-rows">
      {visual.items.map(
        /** Draws one gauge. An overspent bar is full and marks where the budget ended. @param item Purpose. @returns Row. */ (
          item,
        ) => {
          const budget = item.reference ?? 0;
          const goal = visual.kind === 'goal';
          const state = goal ? goalState(item) : budgetState(item);
          return (
            <li key={item.label} data-tone={state.tone}>
              <WalletMark
                icon={iconOf(item.walletId)}
                color={colorOf(item.walletId)}
              />
              <span className="pumi-visual-label">{item.label}</span>
              <strong>{fullFigure(item.value, visual.unit)}</strong>
              <span className="pumi-visual-track" aria-hidden="true">
                <i style={barStyle(item.value, budget)} />
                {!goal && item.value > budget && (
                  <b style={{ left: `${(budget / item.value) * 100}%` }} />
                )}
              </span>
              <span className="pumi-visual-state">
                {state.icon && <Icon name={state.icon} />}
                {state.text}
              </span>
              <span className="pumi-visual-of">
                trên {fullFigure(budget, visual.unit)}
              </span>
            </li>
          );
        },
      )}
    </ul>
  );
}

/** Puts the same purpose of two date ranges side by side.
 * @param props Visual of kind compare.
 * @returns Legend and paired bars.
 */
function ComparedBars({ visual }: PartProps): JSX.Element {
  const max = Math.max(
    ...visual.items.map(
      /** Reads the longer bar of a pair. @param item Pair. @returns Value. */ (
        item,
      ) => Math.max(item.value, item.reference ?? 0),
    ),
  );
  return (
    <>
      <ul className="pumi-visual-legend">
        <li>
          <i data-mark="reference" aria-hidden="true" />
          {visual.referenceLabel}
        </li>
        <li>
          <i data-mark="value" aria-hidden="true" />
          {visual.valueLabel}
        </li>
      </ul>
      <ul className="pumi-visual-rows pumi-visual-rows--pair">
        {visual.items.map(
          /** Draws one pair. @param item Pair. @returns Row. */ (item) => (
            <li key={item.label}>
              <span className="pumi-visual-label">{item.label}</span>
              <span className="pumi-visual-pair" data-mark="reference">
                <span className="pumi-visual-track">
                  <i style={barStyle(item.reference ?? 0, max)} />
                </span>
                {fullFigure(item.reference ?? 0, visual.unit)}
              </span>
              <span className="pumi-visual-pair" data-mark="value">
                <span className="pumi-visual-track">
                  <i style={barStyle(item.value, max)} />
                </span>
                <strong>{fullFigure(item.value, visual.unit)}</strong>
              </span>
            </li>
          ),
        )}
      </ul>
    </>
  );
}

/** Shows a suggested budget move as a diagram of two boxes and an amount.
 * @param props Visual of kind transfer and wallet appearance.
 * @returns Transfer diagram, or null for incomplete data.
 */
function Transfer({ visual, colorOf, iconOf }: PartProps): JSX.Element | null {
  const [from, to] = visual.items;
  if (!from || !to || !visual.total) return null;
  /** Draws one end of the move. @param item Budget before and after. @returns Box. */
  const box = (item: ApiPumiVisualItemDto): JSX.Element => (
    <div className="pumi-visual-box">
      <WalletMark
        icon={iconOf(item.walletId) ?? 'wallet'}
        color={colorOf(item.walletId)}
      />
      <strong>{item.label}</strong>
      <span>Đang còn {fullFigure(item.value, visual.unit)}</span>
      <span>Sau đó {fullFigure(item.reference ?? 0, visual.unit)}</span>
    </div>
  );
  return (
    <div className="pumi-visual-transfer">
      {box(from)}
      <div className="pumi-visual-move">
        <strong>{fullFigure(visual.total, visual.unit)}</strong>
        <Icon name="arrow" />
        <span className="sr-only">chuyển sang</span>
      </div>
      {box(to)}
    </div>
  );
}

const PARTS: Record<string, (props: PartProps) => JSX.Element | null> = {
  bars: Bars,
  budget: BudgetBars,
  columns: PumiColumns,
  compare: ComparedBars,
  flow: PumiFlow,
  goal: BudgetBars,
  projection: PumiProjection,
  transfer: Transfer,
};

const TABLE_HEADINGS: Record<string, [string, string?]> = {
  budget: ['Đã chi', 'Ngân sách'],
  goal: ['Đã đạt', 'Mục tiêu'],
  transfer: ['Đang còn', 'Sau điều chỉnh'],
  projection: ['Đã chi cộng dồn'],
};

export interface PumiVisualProps {
  visual: ApiPumiVisualDto;
  ledger: LedgerState;
  /** Budgets the user has saved from this answer, by purpose. */
  savedBudgets?: Record<string, number>;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
  children?: ReactNode;
}

/** Render an interactive list of backend-verified transactions with one-click classify/view actions.
 * @param props Visual payload and modal callbacks.
 * @returns Transaction list figure.
 */
function TransactionList({
  visual,
  onOpenTransaction,
  onOpenPendingQueue,
}: {
  visual: ApiPumiVisualDto;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
}): JSX.Element {
  const action = visual.action;
  return (
    <figure className="pumi-visual pumi-visual--transactions">
      <figcaption>
        <strong>{visual.title}</strong>
        {visual.subtitle && <span>{visual.subtitle}</span>}
      </figcaption>
      <ul className="pumi-tx-list">
        {visual.items.map(
          /** Render one backend-verified transaction item. @param item Visual item. @param index Fallback key index. @returns List row element. */ (
            item,
            index,
          ) => {
            const status = item.status ?? '';
            const isPending = status.startsWith('pending-');
            const isIncome = status.endsWith('income');
            const canOpen = Boolean(item.transactionId && onOpenTransaction);
            return (
              <li
                key={item.transactionId ?? `${item.label}-${index}`}
                className="pumi-tx-row"
              >
                <div className="pumi-tx-meta">
                  <strong>{item.label}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </div>
                <strong
                  className={`pumi-tx-amount${isIncome ? ' is-income' : ''}`}
                >
                  {isIncome ? '+' : '−'}
                  {fullFigure(item.value, visual.unit)}
                </strong>
                {canOpen && (
                  <button
                    type="button"
                    className={
                      isPending ? 'pumi-tx-btn is-pending' : 'pumi-tx-btn'
                    }
                    onClick={
                      /** Open this transaction modal in place. @returns Nothing. */ () =>
                        onOpenTransaction?.(item.transactionId!)
                    }
                  >
                    {isPending ? 'Phân loại' : 'Xem'}
                  </button>
                )}
              </li>
            );
          },
        )}
      </ul>
      {action?.kind === 'open_pending_queue' && onOpenPendingQueue && (
        <button
          type="button"
          className="pumi-tx-cta"
          onClick={onOpenPendingQueue}
        >
          {`Mở tất cả ${action.count ?? visual.items.length} giao dịch chờ phân loại →`}
        </button>
      )}
      {action?.kind === 'open_transaction' &&
        action.transactionId &&
        onOpenTransaction && (
          <button
            type="button"
            className="pumi-tx-cta"
            onClick={
              /** Open the targeted transaction modal in place. @returns Nothing. */ () =>
                onOpenTransaction(action.transactionId!)
            }
          >
            Mở giao dịch →
          </button>
        )}
    </figure>
  );
}

/** Shows one visual and keeps its figures readable as a table. An unknown kind from a newer server is skipped.
 * @param props Visual data, owner's wallets for colours and icons, saved budgets, modal callbacks, and extra facts for the table area.
 * @returns Figure, or null when the kind is unknown.
 */
export function PumiVisual({
  visual: original,
  ledger,
  savedBudgets,
  onOpenTransaction,
  onOpenPendingQueue,
  children,
}: PumiVisualProps): JSX.Element | null {
  if (original.kind === 'transactions' && original.items.length > 0) {
    return (
      <TransactionList
        visual={original}
        onOpenTransaction={onOpenTransaction}
        onOpenPendingQueue={onOpenPendingQueue}
      />
    );
  }
  // The forecast status belongs to the old budget, so it is dropped with it.
  const visual =
    savedBudgets && original.kind === 'budget'
      ? {
          ...original,
          items: original.items.map(
            /** Shows the saved budget. @param item Purpose. @returns Purpose with its present budget. */ (
              item,
            ) => {
              const saved = item.walletId && savedBudgets[item.walletId];
              return typeof saved === 'number' && saved !== item.reference
                ? { ...item, reference: saved, status: null }
                : item;
            },
          ),
        }
      : original;
  const Part = PARTS[visual.kind];
  if (!Part || visual.items.length === 0) return null;
  const theme =
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  /** Finds the owner's wallet of a mark. @param id Wallet identifier. @returns Wallet, if any. */
  const walletOf = (id?: string | null) =>
    id
      ? [...ledger.purposes, ...ledger.sources, ...ledger.goals].find(
          /** Matches the identifier. @param wallet Owner wallet. @returns Match flag. */ (
            wallet,
          ) => wallet.id === id,
        )
      : undefined;
  const [valueHeading, referenceHeading] = TABLE_HEADINGS[visual.kind] ?? [
    visual.valueLabel ?? 'Giá trị',
    visual.kind === 'compare' ? (visual.referenceLabel ?? '') : undefined,
  ];
  return (
    <figure className="pumi-visual">
      <figcaption>
        <strong>{visual.title}</strong>
        {visual.subtitle && <span>{visual.subtitle}</span>}
      </figcaption>
      <Part
        visual={visual}
        colorOf={
          /** Reads the wallet colour for this theme. @param id Wallet identifier. @returns Colour, if any. */ (
            id,
          ) => {
            const wallet = walletOf(id);
            return wallet && displayColor(wallet.color, theme);
          }
        }
        iconOf={
          /** Reads the wallet icon. @param id Wallet identifier. @returns Icon name, if any. */ (
            id,
          ) => {
            const wallet = walletOf(id);
            return wallet && walletIcon(wallet.icon);
          }
        }
      />
      <details className="pumi-visual-data">
        <summary>Xem số liệu</summary>
        <div>
          <table>
            <thead>
              <tr>
                <th scope="col">Mục</th>
                {referenceHeading && <th scope="col">{referenceHeading}</th>}
                <th scope="col">{valueHeading}</th>
              </tr>
            </thead>
            <tbody>
              {visual.items.map(
                /** Lists one mark. @param item Mark. @returns Table row. */ (
                  item,
                ) => (
                  <tr key={item.label}>
                    <th scope="row">{item.label}</th>
                    {referenceHeading && (
                      <td>{fullFigure(item.reference ?? 0, visual.unit)}</td>
                    )}
                    <td>{fullFigure(item.value, visual.unit)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {children}
        </div>
      </details>
    </figure>
  );
}
