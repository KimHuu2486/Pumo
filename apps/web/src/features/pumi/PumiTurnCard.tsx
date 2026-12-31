/** Purpose: Render a single user-and-assistant Pumi conversation turn with draft, comparison, facts, and clarify actions. */
import type { JSX } from 'react';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { formatDate } from '../../app/domain/dates';
import type { LedgerState } from '../../app/models/index';
import pumiMascot from '../../assets/pumi-card.png';
import { PumiComparison } from './PumiComparison';
import { PumiFactsCard } from './PumiFactsCard';
import { PumiBudgetEditor } from './PumiBudgetEditor';
import { PumiReply } from './PumiReply';
import { PumiVisual } from './PumiVisual';
import { draftFromPlan, draftFromVisual } from './pumi-budget-draft';
import type { PumiComparisonState, PumiTurn } from './pumi-chat-context';

export type PumiDraftTarget = 'sourceId' | 'purposeId' | 'goalId';

interface CandidateOption {
  id: string;
  name: string;
}

interface PumiCandidateChipsProps {
  options?: readonly CandidateOption[];
  label: string;
  selectedId?: string;
  disabled: boolean;
  onPick: (
    option: CandidateOption,
    options: readonly CandidateOption[],
  ) => void;
}

/** Renders the available choices for one draft or clarification field. @param props Choice list and selection handler. @returns Choice buttons, or null for an empty list. */
function PumiCandidateChips({
  options,
  label,
  selectedId,
  disabled,
  onPick,
}: PumiCandidateChipsProps): JSX.Element | null {
  if (!options?.length) return null;
  return (
    <div className="phase2-actions">
      {options.map(
        /** Renders a Pumi candidate. @param option Available option. @returns Candidate button. */
        (option) => (
          <button
            key={option.id}
            type="button"
            className={
              selectedId === option.id ? 'button-primary' : 'button-secondary'
            }
            disabled={disabled}
            onClick={
              /** Chooses this option. @returns No value. */
              () => onPick(option, options)
            }
          >
            {label}: {option.name}
          </button>
        ),
      )}
    </div>
  );
}

export interface PumiTurnCardProps {
  turn: PumiTurn;
  isExpired: boolean;
  busy: boolean;
  ledger: LedgerState;
  token: string;
  onRetry: (turn: PumiTurn) => void;
  onEditDraft: (turnId: string) => void;
  onCancelDraft: (turn: PumiTurn) => void;
  onPickDraftTarget: (
    turn: PumiTurn,
    field: PumiDraftTarget,
    targetId: string,
  ) => void;
  onPickClarifyCandidate: (
    prompt: string,
    candidates: string[],
    chosen: string,
    isWallet: boolean,
  ) => void;
  onComparisonChange: (
    turn: PumiTurn,
    patch: Partial<PumiComparisonState>,
  ) => void;
  onUsageUpdate: (count: number) => void;
  onUnauthorized: () => void;
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
  onBudgetEdit?: (
    turn: PumiTurn,
    amounts: Record<string, number> | undefined,
  ) => void;
  onBudgetSave?: (
    turn: PumiTurn,
    commands: FinanceCommand[],
    amounts: Record<string, number>,
  ) => Promise<void>;
}

/** Renders both sides of a single Pumi conversation turn using state and handlers owned by PumiConversation.
 * @param props Turn data, expiration/busy flags, ledger snapshot, and action callbacks.
 * @returns Turn message pair element.
 */
export function PumiTurnCard({
  turn,
  isExpired,
  busy,
  ledger,
  token,
  onRetry,
  onEditDraft,
  onCancelDraft,
  onPickDraftTarget,
  onPickClarifyCandidate,
  onComparisonChange,
  onUsageUpdate,
  onUnauthorized,
  onOpenBudget,
  onOpenManual,
  onOpenTransaction,
  onOpenPendingQueue,
  onBudgetEdit,
  onBudgetSave,
}: PumiTurnCardProps): JSX.Element {
  const answer = turn.result?.kind === 'answer' ? turn.result : undefined;
  const budgetVisual =
    answer?.visual?.kind === 'budget' ? answer.visual : undefined;
  const budgetDraft =
    onBudgetEdit && onBudgetSave
      ? answer?.plan
        ? draftFromPlan(answer.plan)
        : budgetVisual && draftFromVisual(budgetVisual, ledger)
      : undefined;
  const editing = Boolean(answer?.plan || turn.budgetEdits);
  return (
    <div className="pumi-turn">
      <div className="pumi-message pumi-message--user">
        <span className="sr-only">Bạn: </span>
        {turn.text}
      </div>
      <div className="pumi-message pumi-message--assistant pumi-answer">
        <img
          className="pumi-bot-avatar"
          src={pumiMascot}
          alt=""
          width={30}
          height={36}
        />
        <div className="pumi-bubble">
          <span className="sr-only">Pumi: </span>
          {turn.status === 'pending' ? (
            <div className="pumi-typing" role="status">
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <span className="sr-only">Đang xử lý…</span>
            </div>
          ) : turn.status === 'failed' ? (
            <>
              <p role="alert">{turn.error}</p>
              <div className="pumi-bubble-actions">
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={
                    /** Retry the same usage identity. @returns Nothing. */ () => {
                      onRetry(turn);
                    }
                  }
                >
                  Thử lại yêu cầu
                </button>
              </div>
            </>
          ) : (
            turn.result && (
              <>
                <PumiReply text={turn.result.message} />
                {turn.result.kind === 'draft' && (
                  <div
                    className={`pumi-draft${turn.status === 'cancelled' ? ' pumi-draft--cancelled' : ''}`}
                  >
                    <div className="pumi-draft-head">
                      <h2>Giao dịch nháp</h2>
                      <p role="status">
                        {turn.status === 'cancelled' ? (
                          <span className="phase2-badge phase2-badge--closed">
                            Đã hủy
                          </span>
                        ) : turn.status === 'saved' ? (
                          'Đã ghi giao dịch'
                        ) : isExpired ? (
                          'Hết hạn (quá 24 giờ)'
                        ) : (
                          'Chưa ghi vào sổ'
                        )}
                      </p>
                    </div>
                    <div className="pumi-draft-summary">
                      <strong className="pumi-draft-amount">
                        {turn.result.draft.amount > 0
                          ? `${turn.result.draft.amount.toLocaleString('vi-VN')} ₫`
                          : 'Chưa xác định số tiền'}
                      </strong>
                      <span className="pumi-draft-kind">
                        {turn.result.draft.type === 'recordExpense'
                          ? 'Khoản chi'
                          : turn.result.draft.type === 'recordIncome'
                            ? 'Khoản thu'
                            : 'Chưa xác định loại Thu/Chi'}
                      </span>
                    </div>
                    <p className="pumi-draft-meta">
                      {turn.result.draft.note} ·{' '}
                      {formatDate(turn.result.draft.date)}
                    </p>
                    {turn.status !== 'cancelled' &&
                      (
                        [
                          [
                            'Chọn ví',
                            'sourceId',
                            !turn.result.draft.sourceId ||
                            (turn.result.draft.candidateSources?.length ?? 0) >
                              1
                              ? turn.result.draft.candidateSources
                              : undefined,
                            turn.result.draft.sourceId,
                          ],
                          [
                            'Chọn mục đích',
                            'purposeId',
                            turn.result.draft.candidatePurposes,
                            turn.result.draft.purposeId,
                          ],
                          [
                            'Chọn mục tiêu',
                            'goalId',
                            turn.result.draft.candidateGoals,
                            turn.result.draft.goalId,
                          ],
                        ] as const
                      ).map(
                        /** Renders the choice group for one draft field. @param group Candidate group details. @returns Field choices. */
                        ([label, field, options, selectedId]) => (
                          <PumiCandidateChips
                            key={field}
                            label={label}
                            options={options}
                            selectedId={selectedId}
                            disabled={
                              turn.status !== 'ready' || busy || isExpired
                            }
                            onPick={
                              /** Updates the draft selection. @param option Selected candidate. @returns No value. */
                              (option) =>
                                onPickDraftTarget(turn, field, option.id)
                            }
                          />
                        ),
                      )}
                    {turn.error && <p role="alert">{turn.error}</p>}
                    {turn.status !== 'cancelled' && (
                      <div className="phase2-actions">
                        <button
                          className="button-primary"
                          disabled={
                            turn.status !== 'ready' || busy || isExpired
                          }
                          onClick={
                            /** Require shared validation and explicit confirmation. @returns Nothing. */ () =>
                              onEditDraft(turn.id)
                          }
                        >
                          Kiểm tra và xác nhận
                        </button>
                        <button
                          className="button-secondary"
                          disabled={turn.status !== 'ready' || busy}
                          onClick={
                            /** Discard only this draft. @returns Nothing. */ () =>
                              onCancelDraft(turn)
                          }
                        >
                          Hủy nháp
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {turn.result.kind === 'compare' && (
                  <PumiComparison
                    ledger={ledger}
                    result={turn.result}
                    token={token}
                    onUnauthorized={onUnauthorized}
                    onUsageUpdate={onUsageUpdate}
                    state={
                      turn.comparisonState ?? {
                        first: turn.result.first,
                        second: turn.result.second,
                        comparisonPurpose: turn.result.purposeId ?? '',
                        comparisonSource: turn.result.sourceId ?? '',
                        scopeLabel: turn.result.scopeLabel ?? '',
                        comparison: '',
                        compareFacts: turn.result.compareFacts,
                        visual: turn.result.visual,
                        error: '',
                      }
                    }
                    onChange={
                      /** Retain comparison edits with the conversation across route changes. @param patch Updated controls or result. @returns Nothing. */ (
                        patch,
                      ) => {
                        onComparisonChange(turn, patch);
                      }
                    }
                  />
                )}
                {turn.result.kind === 'answer' && turn.result.visual && (
                  <PumiVisual
                    visual={turn.result.visual}
                    ledger={ledger}
                    savedBudgets={turn.budgetSaved}
                    onOpenTransaction={onOpenTransaction}
                    onOpenPendingQueue={onOpenPendingQueue}
                  >
                    {!turn.result.answerFacts?.hasUnknownData && (
                      <PumiFactsCard
                        answerFacts={turn.result.answerFacts}
                        suggestionFacts={turn.result.suggestionFacts}
                      />
                    )}
                  </PumiVisual>
                )}
                {budgetDraft && editing && (
                  <PumiBudgetEditor
                    draft={budgetDraft}
                    ledger={ledger}
                    amounts={turn.budgetEdits ?? budgetDraft.amounts}
                    saved={Boolean(turn.budgetSaved)}
                    onChange={
                      /** Keeps typed amounts with the conversation. @param amounts Amounts by purpose. @returns Nothing. */ (
                        amounts,
                      ) => onBudgetEdit?.(turn, amounts)
                    }
                    onSave={
                      /** Saves what the user reviewed. @param commands Planning commands. @param amounts Amounts by purpose. @returns Completion. */ async (
                        commands,
                        amounts,
                      ) => onBudgetSave?.(turn, commands, amounts)
                    }
                    onClose={
                      budgetVisual
                        ? /** Goes back to the chart without saving. @returns Nothing. */ () =>
                            onBudgetEdit?.(turn, undefined)
                        : undefined
                    }
                  />
                )}
                {budgetDraft && !editing && (
                  <div className="pumi-bubble-actions">
                    <button
                      type="button"
                      className="button-secondary"
                      onClick={
                        /** Opens the amounts for editing. @returns Nothing. */ () =>
                          onBudgetEdit?.(turn, budgetDraft.amounts)
                      }
                    >
                      Sửa ngân sách tại đây
                    </button>
                  </div>
                )}
                {turn.result.kind === 'answer' &&
                  (!turn.result.visual ||
                    turn.result.answerFacts?.hasUnknownData) &&
                  (turn.result.answerFacts || turn.result.suggestionFacts) && (
                    <PumiFactsCard
                      answerFacts={turn.result.answerFacts}
                      suggestionFacts={turn.result.suggestionFacts}
                    />
                  )}
                {turn.result.kind === 'answer' &&
                  turn.result.canAllocate &&
                  turn.result.allocation &&
                  onOpenBudget && (
                    <div className="pumi-bubble-actions">
                      <button
                        className="button-primary"
                        onClick={
                          /** Open existing editable allocation flow. @returns Nothing. */ () => {
                            if (
                              turn.result?.kind === 'answer' &&
                              turn.result.allocation
                            )
                              onOpenBudget(turn.result.allocation);
                          }
                        }
                      >
                        Mở Phân bổ để kiểm tra
                      </button>
                    </div>
                  )}
                {turn.result.kind === 'clarify' && (
                  <>
                    {(
                      [
                        ['Chọn ví', turn.result.candidateWallets, true],
                        ['Chọn mục đích', turn.result.candidatePurposes, false],
                        ['Chọn mục tiêu', turn.result.candidateGoals, false],
                      ] as const
                    ).map(
                      /** Renders choices that can clarify the prompt. @param group Label and available choices. @returns Clarification choices. */
                      ([label, options, isWallet]) => (
                        <PumiCandidateChips
                          key={label}
                          label={label}
                          options={options}
                          disabled={busy}
                          onPick={
                            /** Rewrites the prompt with the chosen candidate name. @param option Selected candidate. @param candidates Available candidates. @returns No value. */
                            (option, candidates) =>
                              onPickClarifyCandidate(
                                turn.text,
                                candidates.map(
                                  /** Reads one candidate's display name. @param candidate Available candidate. @returns Display name. */
                                  (candidate) => candidate.name,
                                ),
                                option.name,
                                isWallet,
                              )
                          }
                        />
                      ),
                    )}
                    {onOpenManual &&
                      (turn.kind === 'receipt' ||
                        Boolean(
                          turn.result.missingFields?.length ||
                          turn.result.candidateWallets?.length ||
                          turn.result.candidatePurposes?.length ||
                          turn.result.candidateGoals?.length,
                        )) && (
                        <div className="pumi-bubble-actions">
                          <button
                            className="button-secondary"
                            onClick={onOpenManual}
                          >
                            Nhập giao dịch thủ công
                          </button>
                        </div>
                      )}
                  </>
                )}
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
