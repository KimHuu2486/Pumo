/** Purpose: Let the user change budget amounts inside a Pumi answer, by period or by day, and save them. */
import { useId, useRef, useState, type CSSProperties, type JSX } from 'react';
import { displayColor } from '../../app/domain/palette';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { walletIcon } from '../wallets/wallet-helpers';
import {
  checkBudget,
  fromDaily,
  planRange,
  readAmount,
  toDaily,
  type PumiBudgetDraft,
  type PumiBudgetRow,
} from './pumi-budget-draft';
import { fullFigure } from './pumi-visual-scale';

export interface PumiBudgetEditorProps {
  draft: PumiBudgetDraft;
  ledger: LedgerState;
  amounts: Record<string, number>;
  saved: boolean;
  onChange: (amounts: Record<string, number>) => void;
  onSave: (
    commands: FinanceCommand[],
    amounts: Record<string, number>,
  ) => Promise<void>;
  onClose?: () => void;
}

/** Shows one amount per purpose. Nothing is saved before the user presses the button.
 * @param props Draft, live ledger, typed amounts and callbacks.
 * @returns Editable table with its totals.
 */
export function PumiBudgetEditor({
  draft,
  ledger,
  amounts,
  saved,
  onChange,
  onSave,
  onClose,
}: PumiBudgetEditorProps): JSX.Element {
  const id = useId();
  const [daily, setDaily] = useState(false);
  const [typing, setTyping] = useState<{ id: string; text: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // A repeated change after a lost reply keeps its identity, so it is applied once.
  const operations = useRef(new Map<string, string>());
  const check = checkBudget(draft, ledger, amounts);
  const { rows, days, total, left, problem, commands } = check;
  const byDay = daily && days > 0;
  const theme =
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const unspent = rows.reduce(
    /** Adds money still to spend. @param sum Total so far. @param row Purpose. @returns Total. */ (
      sum,
      row,
    ) => sum + Math.max(0, row.amount - row.spent),
    0,
  );
  const aboveIncome =
    !draft.current &&
    draft.usualIncomeVnd > 0 &&
    total + draft.goalsVnd > draft.usualIncomeVnd;

  /** Stores one typed amount.
   * @param row Purpose.
   * @param text Input text.
   * @returns Nothing.
   */
  function type(row: PumiBudgetRow, text: string): void {
    const value = readAmount(text);
    setTyping({ id: row.id, text });
    setError('');
    onChange({
      ...amounts,
      [row.id]: byDay ? fromDaily(value, days, row.spent) : value,
    });
  }

  /** Saves the reviewed amounts and keeps them when it fails. @returns Completion. */
  async function save(): Promise<void> {
    setSaving(true);
    setError('');
    try {
      await onSave(
        commands.map(
          /** Gives each change a stable identity. @param command Planning command. @returns Command with its identity. */ (
            command,
          ) => {
            const key = JSON.stringify(command);
            const operationId =
              operations.current.get(key) ?? crypto.randomUUID();
            operations.current.set(key, operationId);
            return { ...command, operationId };
          },
        ),
        Object.fromEntries(
          rows.map(
            /** Pairs a purpose with its amount. @param row Purpose. @returns Entry. */ (
              row,
            ) => [row.id, row.amount],
          ),
        ),
      );
      operations.current.clear();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Chưa lưu được ngân sách.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="pumi-visual pumi-budget" aria-labelledby={`${id}-name`}>
      <div className="pumi-budget-head">
        <strong id={`${id}-name`}>
          {draft.current ? 'Sửa ngân sách kỳ này' : 'Kế hoạch chi kỳ sau'}
        </strong>
        <span>{planRange(draft.from, draft.until)}</span>
      </div>
      {days > 0 && (
        <div className="pumi-budget-units" role="group" aria-label="Nhập theo">
          {[false, true].map(
            /** Draws one unit choice. @param unit Whether amounts are per day. @returns Button. */ (
              unit,
            ) => (
              <button
                key={String(unit)}
                type="button"
                aria-pressed={daily === unit}
                onClick={
                  /** Shows the same plan in the other unit. @returns Nothing. */ () =>
                    setDaily(unit)
                }
              >
                {unit ? 'Theo ngày' : 'Theo kỳ'}
              </button>
            ),
          )}
        </div>
      )}
      <ul className="pumi-budget-rows">
        {rows.map(
          /** Draws one purpose. @param row Purpose. @returns Row. */ (row) => {
            const shown = byDay
              ? toDaily(row.amount, days, row.spent)
              : row.amount;
            const style: CSSProperties = {
              color: displayColor(row.color, theme),
            };
            return (
              <li key={row.id}>
                <span
                  className="pumi-visual-icon"
                  style={style}
                  aria-hidden="true"
                >
                  <Icon name={walletIcon(row.icon)} />
                </span>
                <label htmlFor={`${id}-${row.id}`}>{row.name}</label>
                <span className="pumi-budget-input">
                  <input
                    id={`${id}-${row.id}`}
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={saving}
                    value={
                      typing?.id === row.id
                        ? typing.text
                        : shown.toLocaleString('vi-VN')
                    }
                    aria-invalid={Boolean(row.error)}
                    aria-describedby={`${id}-${row.id}-note`}
                    onFocus={
                      /** Selects the old amount so that typing replaces it. @param event Focus event. @returns Nothing. */ (
                        event,
                      ) => event.currentTarget.select()
                    }
                    onBlur={
                      /** Shows separators again. @returns Nothing. */ () =>
                        setTyping(undefined)
                    }
                    onChange={
                      /** Reads the typed amount. @param event Input event. @returns Nothing. */ (
                        event,
                      ) => type(row, event.target.value)
                    }
                  />
                  <span aria-hidden="true">₫</span>
                </span>
                <span
                  className="pumi-budget-note"
                  id={`${id}-${row.id}-note`}
                  data-tone={row.error ? 'over' : undefined}
                >
                  {row.error ??
                    [
                      draft.current && `Đã chi ${fullFigure(row.spent, 'vnd')}`,
                      byDay && `Cả kỳ ${fullFigure(row.amount, 'vnd')}`,
                      !draft.current &&
                        !byDay &&
                        row.usualVnd > 0 &&
                        `Thường chi ${fullFigure(row.usualVnd, 'vnd')}`,
                    ]
                      .filter(Boolean)
                      .join('. ')}
                </span>
              </li>
            );
          },
        )}
      </ul>
      <dl className="pumi-budget-total">
        <dt>Tổng cả kỳ</dt>
        <dd>{fullFigure(total, 'vnd')}</dd>
        {days > 0 && (
          <>
            <dt>{draft.current ? `Còn ${days} ngày, mỗi ngày` : 'Mỗi ngày'}</dt>
            <dd>{fullFigure(Math.floor(unspent / days), 'vnd')}</dd>
          </>
        )}
        {left !== undefined && (
          <>
            <dt>Chưa phân bổ sau khi lưu</dt>
            <dd data-tone={left < 0 ? 'over' : undefined}>
              {fullFigure(left, 'vnd')}
            </dd>
          </>
        )}
        {!draft.current && draft.goalsVnd > 0 && (
          <>
            <dt>Để dành cho mục tiêu</dt>
            <dd>{fullFigure(draft.goalsVnd, 'vnd')}</dd>
          </>
        )}
        {!draft.current && draft.usualIncomeVnd > 0 && (
          <>
            <dt>Thu nhập trung bình kỳ trước</dt>
            <dd>{fullFigure(draft.usualIncomeVnd, 'vnd')}</dd>
          </>
        )}
      </dl>
      {aboveIncome && (
        <p className="pumi-budget-note" data-tone="warn">
          Kế hoạch đang cao hơn thu nhập trung bình các kỳ trước.
        </p>
      )}
      {(error || problem) && (
        <p className="pumi-budget-note" data-tone="over" role="alert">
          {error || problem}
        </p>
      )}
      <div className="phase2-actions">
        <button
          type="button"
          className="button-primary"
          disabled={saving || commands.length === 0}
          onClick={
            /** Saves what is on screen. @returns Nothing. */ () => void save()
          }
        >
          {saving
            ? 'Đang lưu…'
            : draft.current
              ? 'Lưu ngân sách'
              : 'Lưu kế hoạch'}
        </button>
        {onClose && (
          <button
            type="button"
            className="button-secondary"
            disabled={saving}
            onClick={onClose}
          >
            Hủy
          </button>
        )}
        {!saving && saved && commands.length === 0 && !problem && (
          <span role="status">Đã lưu</span>
        )}
      </div>
    </section>
  );
}
