/** Purpose: Share transaction draft state, validation, fields, previews and option renderers across wallet forms. */
import { TargetOptions } from '../../components/TargetOptions';
import { useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, JSX } from 'react';
import { apiMode, businessTime } from '../../app/data/api-client';
import { formatDate, getScenarioDate } from '../../app/domain/dates';
import {
  formatAmountNumber,
  formatMoney,
  parseMoney,
} from '../../app/domain/money';
import { Icon } from '../../components/Button';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { displayColor } from '../../app/domain/palette';
import {
  getLedgerBudget,
  getLedgerReport,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import {
  getBudget,
  getSourceBalance,
} from '../../app/domain/prototype-selectors';
import type {
  FinancialSnapshot as PrototypeState,
  LedgerState,
} from '../../app/models/index';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import {
  walletIcon,
  EMPTY_SOURCE_LABEL,
  getAvailableManualSources,
} from './wallet-helpers';

export type TransactionEntryKind = 'expense' | 'income' | 'transfer' | '';
type FieldErrors = Record<string, string>;

export interface SubmittedTransactionForm {
  kind: 'expense' | 'income' | 'transfer';
  amount: number;
  sourceId: string;
  toSourceId: string;
  purposeId: string;
  goalId: string;
  date: string;
  time: string;
  note: string;
  operationId: string;
}

const DIALOG_TABS: readonly {
  kind: 'expense' | 'income' | 'transfer';
  label: string;
}[] = [
  { kind: 'expense', label: 'Chi' },
  { kind: 'income', label: 'Thu' },
  { kind: 'transfer', label: 'Chuyển ví' },
];

/** Parse a money string safely for live previews without throwing. @param value Raw amount text. @returns Parsed VND or zero. */
function previewMoneyAmount(value: string): number {
  if (!value) return 0;
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}

/** Validate dialog transaction date against calendar validity, period bounds and today. @param date Business date YYYY-MM-DD. @param state Workspace snapshot. @param fullLedger Whether full phase-2 ledger is active. @returns Error text or empty string. */
function validateDialogDate(
  date: string,
  state: PrototypeState,
  fullLedger: boolean,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Vui lòng chọn ngày hợp lệ';
  const parsed = new Date(`${date}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  )
    return 'Ngày không hợp lệ';
  if (!fullLedger && (date < state.period.start || date > state.period.end))
    return `Ngày phải thuộc kỳ ${formatDate(state.period.start)}–${formatDate(state.period.end)}`;
  return date > getScenarioDate() ? 'Ngày không được sau ngày hiện tại' : '';
}

/** Render `<option>` elements for source wallets with optional formatted balances. @param props Snapshot, source list and balance display flag. @returns Option elements fragment. */
export function SourceOptions({
  state,
  sources,
  showBalance,
}: {
  state: PrototypeState;
  sources: readonly PrototypeState['sources'][number][];
  showBalance: boolean;
}): JSX.Element {
  const theme = useActiveTheme();
  if (sources.length === 0) {
    return (
      <option value="" disabled>
        {EMPTY_SOURCE_LABEL}
      </option>
    );
  }
  return (
    <>
      {sources.map(
        /** Render one source option. @param source Source wallet. @returns Option element. */ (
          source,
        ) => (
          <option
            key={source.id}
            value={source.id}
            className={showBalance ? 'wallet-choice' : undefined}
          >
            {showBalance ? (
              <>
                <span
                  aria-hidden="true"
                  className="choice-icon"
                  style={{
                    color:
                      'color' in source
                        ? displayColor(source.color, theme)
                        : 'var(--brand-text)',
                  }}
                >
                  <Icon
                    name={walletIcon('icon' in source ? source.icon : 'wallet')}
                  />
                </span>
                <span>{source.name}</span>{' '}
                <span className="choice-money">
                  <span>(</span>
                  {formatMoney(getSourceBalance(state, source.id))}
                  <span>)</span>
                </span>
              </>
            ) : (
              source.name
            )}
          </option>
        ),
      )}
    </>
  );
}

/** Render the shared form error banner and Cancel/Submit action row. @param props Error banner text, button states and cancel callback. @returns Footer markup. */
export function TransactionFormFooter({
  error,
  pending = false,
  submitDisabled = false,
  submitLabel,
  onCancel,
}: {
  error: string;
  pending?: boolean;
  submitDisabled?: boolean;
  submitLabel: string;
  onCancel: () => void;
}): JSX.Element {
  return (
    <>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="secondary"
          onClick={onCancel}
          disabled={pending}
        >
          Hủy
        </button>
        <button
          type="submit"
          className="primary"
          disabled={pending || submitDisabled}
        >
          {submitLabel}
        </button>
      </div>
    </>
  );
}

interface TransactionFormCoreProps {
  state: PrototypeState;
  variant: 'dialog' | 'editor' | 'recurring';
  showTime?: boolean;
  initialKind?: TransactionEntryKind;
  initialAmount?: string;
  initialSourceId?: string;
  initialTarget?: string;
  initialDate?: string;
  initialTime?: string;
  initialNote?: string;
  allowEmptyKind?: boolean;
  isPumiOrigin?: boolean;
  onSubmit: (submission: SubmittedTransactionForm) => Promise<void>;
  onCancel: () => void;
}

/** Shared transaction entry form core supporting both ExpenseDialog and TransactionEditor layouts. @param props Snapshot, layout variant, initial draft values and submission handlers. @returns Rendered form element. */
export function TransactionFormCore({
  state,
  variant,
  showTime = false,
  initialKind = 'expense',
  initialAmount = '',
  initialSourceId,
  initialTarget = '',
  initialDate,
  initialTime,
  initialNote = '',
  allowEmptyKind = false,
  isPumiOrigin = false,
  onSubmit,
  onCancel,
}: TransactionFormCoreProps): JSX.Element {
  const isDialog = variant === 'dialog';
  const recurring = variant === 'recurring';
  const isLedger = 'goals' in state;
  const ledger = isLedger ? (state as LedgerState) : null;
  const availableSources = getAvailableManualSources(state);
  const rememberedSource = availableSources.some(
    /** Match remembered source. @param s Source wallet. @returns Match flag. */ (
      s,
    ) => s.id === state.lastSourceId,
  )
    ? state.lastSourceId
    : (availableSources[0]?.id ?? '');
  const secondSource =
    availableSources.find(
      /** Pick distinct destination source. @param s Source wallet. @returns Match flag. */ (
        s,
      ) => s.id !== rememberedSource,
    )?.id ??
    availableSources[0]?.id ??
    '';

  const [draft, setDraft] = useState({
    kind:
      isDialog && !isLedger ? ('expense' as TransactionEntryKind) : initialKind,
    amount: initialAmount,
    sourceId: initialSourceId ?? rememberedSource,
    toSourceId: secondSource,
    target: initialTarget,
    date: initialDate ?? getScenarioDate(),
    time: initialTime ?? businessTime(),
    note: initialNote,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const operationIdRef = useRef(crypto.randomUUID());
  const segRef = useRef<HTMLDivElement>(null);
  const activeKind = isDialog ? draft.kind || 'expense' : draft.kind;
  useSlidingIndicator(segRef, '[aria-selected="true"]', activeKind);

  const amount = previewMoneyAmount(draft.amount);
  const selectedSource = state.sources.find(
    /** Match selected source wallet. @param s Source wallet. @returns Match flag. */ (
      s,
    ) => s.id === draft.sourceId,
  );
  const balance = selectedSource
    ? getSourceBalance(state, selectedSource.id)
    : 0;
  const targetPurposeId = draft.target.startsWith('purpose:')
    ? draft.target.slice(8)
    : !draft.target.startsWith('goal:')
      ? draft.target
      : '';
  const targetGoalId = draft.target.startsWith('goal:')
    ? draft.target.slice(5)
    : '';
  const bookingPeriod = ledger
    ? ledger.periods.find(
        /** Match the draft date to its inclusive budget period. @param period Candidate. @returns Whether it covers the date. */
        (period) => period.start <= draft.date && draft.date <= period.end,
      )
    : draft.date >= state.period.start && draft.date <= state.period.end
      ? state.period
      : undefined;
  /** Resolve a budget only when the selected date has a known period.
   * @param id Purpose identifier.
   * @returns Budget for that period, if available.
   */
  function bookingBudget(id: string) {
    if (!bookingPeriod) return undefined;
    return ledger
      ? getLedgerBudget(ledger, id, bookingPeriod.id)
      : getBudget(state, id);
  }
  const budget =
    isDialog && activeKind === 'expense' && targetPurposeId
      ? bookingBudget(targetPurposeId)
      : null;
  const selectedGoal =
    activeKind === 'expense' && targetGoalId && ledger
      ? ledger.goals.find(
          /** Match selected savings goal. @param g Savings goal. @returns Match flag. */ (
            g,
          ) => g.id === targetGoalId,
        )
      : undefined;
  const extraGoalSpend = selectedGoal
    ? Math.max(amount - selectedGoal.held, 0)
    : 0;
  const ledgerSummary =
    selectedGoal && ledger ? getLedgerSummary(ledger) : null;

  const expensePurposes = state.purposes.filter(
    /** Keep active expense purposes. @param p Purpose wallet. @returns Active expense flag. */ (
      p,
    ) => p.kind === 'expense' && p.active,
  );
  const incomePurposes = state.purposes.filter(
    /** Keep active income purposes. @param p Purpose wallet. @returns Active income flag. */ (
      p,
    ) => p.kind === 'income' && p.active,
  );
  const activeGoals =
    ledger?.goals.filter(
      /** Keep active savings goals. @param g Savings goal. @returns Active flag. */ (
        g,
      ) => g.status === 'active',
    ) ?? [];

  /** Map logical field name to variant DOM id. @param key Field key. @returns DOM id. */
  function fieldId(key: string): string {
    return isDialog ? key : `tx-${key === 'sourceId' ? 'source' : key}`;
  }

  /** Build optional ARIA error props for dialog-mode fields. @param key Field name. @returns ARIA attributes. */
  function fieldAria(key: string): {
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
  } {
    if (!isDialog) return {};
    const msg = errors[key];
    return {
      'aria-invalid': !!msg,
      'aria-describedby': msg ? `${fieldId(key)}-error` : undefined,
    };
  }

  /** Switch the active quick-entry dialog tab and clear target and error state. @param nextKind Target tab kind. @returns No value. */
  function switchKind(nextKind: 'expense' | 'income' | 'transfer'): void {
    if (pending) return;
    setDraft(
      /** Update tab kind and reset target. @param prev Previous draft. @returns Updated draft. */ (
        prev,
      ) => ({ ...prev, kind: nextKind, target: '' }),
    );
    setErrors({});
    setFailure('');
    operationIdRef.current = crypto.randomUUID();
  }

  /** Validate all dialog inputs before submit or blur. @returns Map of field validation errors. */
  function validateDialog(): FieldErrors {
    const result: FieldErrors = {};
    let value = 0;
    try {
      value = parseMoney(draft.amount);
    } catch (error) {
      result.amount = errorMessage(error);
    }
    if (
      !availableSources.some(
        /** Verify active source. @param s Source wallet. @returns Match flag. */ (
          s,
        ) => s.id === draft.sourceId && s.active,
      )
    ) {
      result.sourceId = 'Vui lòng chọn ví nguồn';
    } else if (
      !apiMode &&
      (activeKind === 'expense' || activeKind === 'transfer') &&
      value > balance
    ) {
      result.amount = `Số dư có thể dùng là ${formatMoney(balance)}`;
    }
    if (activeKind === 'transfer') {
      if (!draft.toSourceId) result.toSourceId = 'Vui lòng chọn ví nhận';
      else if (draft.toSourceId === draft.sourceId)
        result.toSourceId = 'Ví nhận phải khác ví chuyển';
    } else if (activeKind === 'expense' && draft.target) {
      const hasPurpose = expensePurposes.some(
        /** Verify expense purpose exists. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) => p.id === targetPurposeId,
      );
      const hasGoal = activeGoals.some(
        /** Verify active goal exists. @param g Savings goal. @returns Match flag. */ (
          g,
        ) => g.id === targetGoalId,
      );
      if (!hasPurpose && !hasGoal)
        result.target = 'Mục đích đã chọn không còn hoạt động';
    }
    const invalidDate = validateDialogDate(draft.date, state, isLedger);
    if (invalidDate) result.date = invalidDate;
    const maxNoteLen = apiMode && isLedger ? 500 : 200;
    if (draft.note.trim().length > maxNoteLen)
      result.note = `Ghi chú tối đa ${maxNoteLen} ký tự`;
    return result;
  }

  /** Update a draft field value and rotate operation idempotency key. @param event Change event. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const { name, value } = event.target;
    setDraft(
      /** Computes next draft while auto-swapping duplicate transfer wallets. @param current Previous draft state. @returns Next draft state. */ (
        current,
      ) => {
        if (
          activeKind === 'transfer' &&
          name === 'sourceId' &&
          value === current.toSourceId
        ) {
          const fallbackTo =
            availableSources.find(
              /** Pick a different destination wallet. @param item Candidate wallet. @returns Match flag. */ (
                item,
              ) => item.id !== value,
            )?.id ?? '';
          return {
            ...current,
            sourceId: value,
            toSourceId:
              current.sourceId !== value ? current.sourceId : fallbackTo,
          };
        }
        if (
          activeKind === 'transfer' &&
          name === 'toSourceId' &&
          value === current.sourceId
        ) {
          const fallbackFrom =
            availableSources.find(
              /** Pick a different source wallet. @param item Candidate wallet. @returns Match flag. */ (
                item,
              ) => item.id !== value,
            )?.id ?? '';
          return {
            ...current,
            sourceId:
              current.toSourceId !== value ? current.toSourceId : fallbackFrom,
            toSourceId: value,
          };
        }
        return {
          ...current,
          [name]: value,
          ...(name === 'kind' ? { target: '' } : {}),
        };
      },
    );
    if (isDialog) setErrors({ ...errors, [name]: '' });
    setFailure('');
    operationIdRef.current = crypto.randomUUID();
  }

  /** Validate one dialog field on blur and format valid amounts. @param event Blur event. @returns No value. */
  function blur(event: FocusEvent<HTMLInputElement | HTMLSelectElement>): void {
    if (!isDialog) return;
    const { name, value } = event.target;
    if (!value && !errors[name]) return;
    const next = validateDialog();
    setErrors({ ...errors, [name]: next[name] ?? '' });
    if (name === 'amount' && !next.amount) {
      setDraft({ ...draft, amount: formatAmountNumber(parseMoney(value)) });
    }
  }

  /** Validate according to the active variant and delegate persistence to `onSubmit`. @param event Form submit event. @returns Promise settling after completion. */
  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (pendingRef.current) return;
    setFailure('');
    try {
      let parsedAmount = 0;
      let submitKind: 'expense' | 'income' | 'transfer';
      if (isDialog) {
        const invalid = validateDialog();
        setErrors(invalid);
        const first = Object.keys(invalid)[0];
        if (first) {
          event.currentTarget
            .querySelector<HTMLElement>(`[name="${first}"]`)
            ?.focus();
          return;
        }
        parsedAmount = parseMoney(draft.amount);
        submitKind = (activeKind || 'expense') as
          'expense' | 'income' | 'transfer';
      } else {
        if (draft.kind !== 'expense' && draft.kind !== 'income')
          throw new Error('Vui lòng chọn loại giao dịch Thu hoặc Chi.');
        parsedAmount = parseMoney(draft.amount);
        if (!draft.sourceId) throw new Error('Chọn ví nguồn.');
        const today = getScenarioDate();
        const latestTime = businessTime();
        if (
          !draft.date ||
          draft.date > today ||
          !draft.time ||
          (draft.date === today && draft.time > latestTime)
        )
          throw new Error('Ngày giờ không được sau thời điểm hiện tại.');
        submitKind = draft.kind;
      }

      pendingRef.current = true;
      setPending(true);
      await onSubmit({
        kind: submitKind,
        amount: parsedAmount,
        sourceId: draft.sourceId,
        toSourceId: draft.toSourceId,
        purposeId: targetPurposeId,
        goalId: targetGoalId,
        date: draft.date,
        time: showTime
          ? draft.time
          : draft.date === getScenarioDate()
            ? businessTime()
            : '18:00',
        note: isDialog ? draft.note.trim() : draft.note,
        operationId: operationIdRef.current,
      });
    } catch (error) {
      setFailure(
        isDialog
          ? errorMessage(error)
          : error instanceof Error
            ? error.message
            : 'Chưa thể lưu. Dữ liệu được giữ nguyên.',
      );
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const showTarget =
    activeKind !== 'transfer' &&
    (isDialog
      ? activeKind === 'expense' || (!apiMode && incomePurposes.length > 0)
      : activeKind !== '' && (!apiMode || activeKind === 'expense'));
  const targetPurposes =
    activeKind === 'expense' ? expensePurposes : incomePurposes;
  /** Describe the current period or held funds while choosing a destination.
   * @param id Wallet or goal identifier.
   * @param goal Whether this is a savings goal.
   * @returns Amount with its meaning, when available.
   */
  function targetAmount(id: string, goal: boolean): string | undefined {
    if (goal) {
      const item = activeGoals.find(
        /** Match the goal by ID. @param g Candidate. @returns Match. */ (g) =>
          g.id === id,
      );
      return item ? 'Đang dành ' + formatMoney(item.held) : undefined;
    }
    if (activeKind === 'income') {
      if (!ledger || !bookingPeriod || ledger.hitEntryCap) return undefined;
      const report = getLedgerReport(ledger, {
        from: bookingPeriod.start,
        to: bookingPeriod.end,
        purposeId: id,
        type: 'income',
      });
      return 'Đã thu ' + formatMoney(report.income);
    }
    const current = bookingBudget(id);
    if (!current) return undefined;
    if (current.over > 0) return 'Vượt ' + formatMoney(current.over);
    return current.limit
      ? 'Còn ' + formatMoney(current.remaining)
      : 'Chưa phân bổ';
  }
  const targetLabel =
    activeKind === 'expense'
      ? isDialog
        ? 'Mục đích chi (tùy chọn)'
        : 'Mục đích hoặc mục tiêu (tùy chọn)'
      : isDialog
        ? 'Nguồn thu (tùy chọn)'
        : 'Mục đích thu (tùy chọn)';
  const targetEmpty = 'Không chọn mục đích';

  const nextBalance =
    activeKind === 'income' ? balance + amount : balance - amount;
  const submitLabel = pending
    ? 'Đang lưu…'
    : isDialog
      ? activeKind === 'income'
        ? 'Lưu khoản thu'
        : activeKind === 'transfer'
          ? 'Xác nhận chuyển ví'
          : 'Lưu khoản chi'
      : isPumiOrigin
        ? 'Xác nhận giao dịch'
        : 'Lưu giao dịch';

  const pairDateWithNote =
    isDialog && (activeKind === 'transfer' || showTarget);

  const noteField = (
    <Field
      label="Ghi chú (tùy chọn)"
      id={fieldId('note')}
      error={isDialog ? errors.note : undefined}
      className={isDialog && !pairDateWithNote ? 'full' : undefined}
    >
      <input
        id={fieldId('note')}
        name="note"
        value={draft.note}
        onChange={change}
        onBlur={blur}
        placeholder={
          isDialog
            ? activeKind === 'income'
              ? 'Ví dụ: Lương tháng 11, thưởng dự án…'
              : activeKind === 'transfer'
                ? 'Ví dụ: Rút tiền mặt từ ngân hàng…'
                : 'Bạn đã chi cho việc gì?'
            : undefined
        }
        maxLength={apiMode && isLedger ? 500 : 200}
        {...fieldAria('note')}
      />
    </Field>
  );

  const dateField = (
    <Field
      label="Ngày giao dịch"
      id={fieldId('date')}
      error={isDialog ? errors.date : undefined}
      className={!isDialog && !showTime ? 'full' : undefined}
    >
      <input
        id={fieldId('date')}
        name="date"
        type="date"
        value={draft.date}
        onChange={change}
        onBlur={blur}
        min={isDialog && !isLedger ? state.period.start : undefined}
        max={getScenarioDate()}
        {...fieldAria('date')}
      />
    </Field>
  );

  return (
    <form
      className={isDialog ? undefined : 'phase2-form'}
      noValidate
      onSubmit={handleSubmit}
    >
      {isDialog && isLedger && (
        <div
          ref={segRef}
          className="dialog-segmented"
          role="tablist"
          aria-label="Loại giao dịch"
        >
          <span
            className="dialog-segmented-thumb"
            data-sliding-indicator=""
            aria-hidden="true"
          />
          {DIALOG_TABS.map(
            /** Render one transaction kind tab. @param tab Tab metadata. @returns Tab button. */ (
              tab,
            ) => (
              <button
                key={tab.kind}
                type="button"
                role="tab"
                aria-selected={activeKind === tab.kind}
                className={activeKind === tab.kind ? 'active' : ''}
                disabled={
                  tab.kind === 'transfer' && availableSources.length < 2
                }
                onClick={
                  /** Switch active tab. @returns No value. */ () =>
                    switchKind(tab.kind)
                }
              >
                {tab.label}
              </button>
            ),
          )}
        </div>
      )}

      <div
        className={
          isDialog
            ? 'form-grid'
            : recurring
              ? 'phase2-fields rc-payment'
              : 'phase2-fields'
        }
      >
        <Field
          label="Số tiền"
          id={fieldId('amount')}
          error={isDialog ? errors.amount : undefined}
          className="full"
        >
          <div className="money-input money-input--hero">
            <input
              id={fieldId('amount')}
              name="amount"
              autoFocus={isDialog}
              value={draft.amount}
              onChange={change}
              onBlur={blur}
              placeholder="0"
              inputMode="numeric"
              {...fieldAria('amount')}
            />
            <span>₫</span>
          </div>
        </Field>

        {variant === 'editor' && (
          <Field label="Loại giao dịch" id="tx-kind">
            <select
              id="tx-kind"
              name="kind"
              value={draft.kind}
              onChange={change}
            >
              {allowEmptyKind && (
                <option value="">Chọn loại Thu hoặc Chi</option>
              )}
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
            </select>
          </Field>
        )}

        <Field
          label={activeKind === 'transfer' ? 'Ví chuyển' : 'Ví nguồn'}
          id={fieldId('sourceId')}
          className={
            recurring ? (showTarget ? 'rc-wallet' : 'full') : undefined
          }
          error={isDialog ? errors.sourceId : undefined}
        >
          <select
            id={fieldId('sourceId')}
            name="sourceId"
            value={availableSources.length > 0 ? draft.sourceId : ''}
            onChange={change}
            onBlur={blur}
            {...fieldAria('sourceId')}
          >
            {!isDialog && availableSources.length > 0 && (
              <option value="">Chọn nguồn tiền</option>
            )}
            <SourceOptions
              state={state}
              sources={availableSources}
              showBalance={isDialog}
            />
          </select>
        </Field>

        {activeKind === 'transfer' ? (
          <Field label="Ví nhận" id="toSourceId" error={errors.toSourceId}>
            <select
              id="toSourceId"
              name="toSourceId"
              value={availableSources.length > 0 ? draft.toSourceId : ''}
              onChange={change}
              onBlur={blur}
              {...fieldAria('toSourceId')}
            >
              <SourceOptions
                state={state}
                sources={
                  availableSources.length >= 2
                    ? availableSources.filter(
                        /** Exclude selected source wallet from destination choices. @param item Candidate wallet. @returns Keep flag. */ (
                          item,
                        ) => item.id !== draft.sourceId,
                      )
                    : availableSources
                }
                showBalance
              />
            </select>
          </Field>
        ) : showTarget ? (
          <Field
            label={
              recurring
                ? activeKind === 'expense'
                  ? 'Mục đích / Mục tiêu'
                  : 'Mục đích thu'
                : targetLabel
            }
            id={fieldId('target')}
            error={
              isDialog && activeKind === 'expense' ? errors.target : undefined
            }
            className={recurring ? 'rc-wallet' : !isDialog ? 'full' : undefined}
          >
            <select
              id={fieldId('target')}
              name="target"
              className="transaction-target"
              aria-label={recurring ? targetLabel : undefined}
              value={draft.target}
              onChange={change}
              onBlur={activeKind === 'expense' ? blur : undefined}
              {...(activeKind === 'expense' ? fieldAria('target') : {})}
            >
              <option value="">{targetEmpty}</option>
              <TargetOptions
                purposes={targetPurposes}
                amountLabel={targetAmount}
                goals={activeKind === 'expense' ? activeGoals : []}
              />
            </select>
          </Field>
        ) : null}

        {pairDateWithNote ? (
          <div className="dialog-date-note-row">
            {dateField}
            {noteField}
          </div>
        ) : (
          <>
            {dateField}
            {showTime && (
              <Field label="Giờ giao dịch" id={fieldId('time')}>
                <input
                  id={fieldId('time')}
                  name="time"
                  type="time"
                  value={draft.time}
                  onChange={change}
                />
              </Field>
            )}
            {isDialog && noteField}
          </>
        )}
      </div>

      {!isDialog && noteField}

      {isDialog ? (
        <div
          className="expense-preview expense-preview--inline"
          aria-live="polite"
        >
          <div className="expense-preview-line">
            <span>
              Số dư dự kiến sau khi lưu
              {selectedSource ? ` (${selectedSource.name})` : ''}
            </span>
            <span className="expense-preview-flow">
              <span className="expense-preview-before">
                {formatMoney(balance)}
              </span>
              <span aria-hidden="true">→</span>
              <strong className={nextBalance < 0 ? 'negative' : ''}>
                {formatMoney(nextBalance)}
              </strong>
            </span>
          </div>
          {apiMode &&
            (activeKind === 'expense' || activeKind === 'transfer') &&
            amount > balance && (
              <p className="warning">
                Số tiền đang vượt số dư hiển thị ({formatMoney(balance)}). Máy
                chủ sẽ kiểm tra số dư thực tế khi lưu.
              </p>
            )}
          {budget && amount > budget.remaining && (
            <p className="warning">
              Khoản chi vượt ngân sách còn lại{' '}
              {formatMoney(Math.max(budget.spent + amount - budget.limit, 0))}.
              Bạn vẫn có thể lưu nếu ví nguồn đủ tiền.
            </p>
          )}
        </div>
      ) : (
        <div className="expense-preview expense-preview--inline transaction-balance-preview">
          <div>
            <span>Số dư hiện tại</span>
            <strong>{formatMoney(balance)}</strong>
          </div>
          <div>
            <span>Số dư dự kiến</span>
            <strong>
              {draft.kind === '' ? '—' : formatMoney(nextBalance)}
            </strong>
          </div>
        </div>
      )}

      {selectedGoal && ledgerSummary && amount > 0 && (
        <div className="expense-preview goal-spend-preview" aria-live="polite">
          <strong>{selectedGoal.name}</strong>
          <dl>
            <div>
              <dt>Còn trong quỹ</dt>
              <dd>{formatMoney(Math.max(selectedGoal.held - amount, 0))}</dd>
            </div>
            <div>
              <dt>Tổng đã chi</dt>
              <dd>{formatMoney(selectedGoal.used + amount)}</dd>
            </div>
          </dl>
          {extraGoalSpend > 0 && (
            <p className="warning">
              Vượt tiền đang dành {formatMoney(extraGoalSpend)}; phần vượt lấy
              từ tiền chưa phân bổ.{' '}
              {extraGoalSpend > ledgerSummary.unallocated
                ? `Sau ghi sẽ thiếu bảo đảm ${formatMoney(ledgerSummary.shortfall + extraGoalSpend - ledgerSummary.unallocated)}; cần kiểm tra lại kế hoạch.`
                : `Chưa phân bổ dự kiến còn ${formatMoney(ledgerSummary.unallocated - extraGoalSpend)}.`}
            </p>
          )}
        </div>
      )}

      <TransactionFormFooter
        error={failure}
        pending={pending}
        submitLabel={submitLabel}
        onCancel={onCancel}
      />
    </form>
  );
}
