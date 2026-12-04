/** Purpose: Render a single user-and-assistant Pumi conversation turn with draft, comparison, facts, and clarify actions. */
import type { JSX } from 'react';
import type { LedgerState } from '../../app/models/index';
import pumiMascot from '../../assets/pumi-card.png';
import { PumiComparison } from './PumiComparison';
import { PumiFactsCard } from './PumiFactsCard';
import type { PumiComparisonState, PumiTurn } from './pumi-chat-context';

export interface PumiTurnCardProps {
  turn: PumiTurn;
  isExpired: boolean;
  busy: boolean;
  ledger: LedgerState;
  token: string;
  onRetry: (turn: PumiTurn) => void;
  onEditDraft: (turnId: string) => void;
  onCancelDraft: (turn: PumiTurn) => void;
  onPickDraftSource: (turn: PumiTurn, sourceId: string) => void;
  onPickDraftPurpose: (turn: PumiTurn, purposeId: string) => void;
  onPickDraftGoal: (turn: PumiTurn, goalId: string) => void;
  onPickClarifyCandidate: (
    prompt: string,
    candidates: string[],
    chosen: string,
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
  onPickDraftSource,
  onPickDraftPurpose,
  onPickDraftGoal,
  onPickClarifyCandidate,
  onComparisonChange,
  onUsageUpdate,
  onUnauthorized,
  onOpenBudget,
  onOpenManual,
}: PumiTurnCardProps): JSX.Element {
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
            </>
          ) : (
            turn.result && (
              <>
                <p>{turn.result.message}</p>
                {turn.result.kind === 'draft' && (
                  <div
                    className={`pumi-draft${turn.status === 'cancelled' ? ' pumi-draft--cancelled' : ''}`}
                  >
                    <h2>Giao dịch nháp</h2>
                    <p>
                      {!turn.result.draft.type
                        ? 'Chưa xác định loại Thu/Chi, '
                        : ''}
                      {turn.result.draft.amount > 0
                        ? `${turn.result.draft.amount.toLocaleString('vi-VN')} ₫`
                        : 'Chưa xác định số tiền'}
                      , {turn.result.draft.note}, {turn.result.draft.date}
                    </p>
                    {turn.status !== 'cancelled' &&
                      turn.result.draft.candidateSources &&
                      (turn.result.draft.candidateSources.length > 1 ||
                        (!turn.result.draft.sourceId &&
                          turn.result.draft.candidateSources.length > 0)) && (
                        <div className="phase2-actions">
                          {turn.result.draft.candidateSources.map(
                            /** Renders one selectable wallet option for an ambiguous draft. @param option Wallet option. @returns Selection button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className={
                                  turn.result?.kind === 'draft' &&
                                  turn.result.draft.sourceId === option.id
                                    ? 'button-primary'
                                    : 'button-secondary'
                                }
                                disabled={
                                  turn.status !== 'ready' || busy || isExpired
                                }
                                onClick={
                                  /** Picks the selected source wallet for this draft. @returns No value. */ () =>
                                    onPickDraftSource(turn, option.id)
                                }
                              >
                                Chọn ví: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {turn.status !== 'cancelled' &&
                      turn.result.draft.candidatePurposes &&
                      turn.result.draft.candidatePurposes.length > 0 && (
                        <div className="phase2-actions">
                          {turn.result.draft.candidatePurposes.map(
                            /** Renders one selectable purpose option for an ambiguous draft. @param option Purpose option. @returns Selection button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className={
                                  turn.result?.kind === 'draft' &&
                                  turn.result.draft.purposeId === option.id
                                    ? 'button-primary'
                                    : 'button-secondary'
                                }
                                disabled={
                                  turn.status !== 'ready' || busy || isExpired
                                }
                                onClick={
                                  /** Picks the selected purpose wallet for this draft. @returns No value. */ () =>
                                    onPickDraftPurpose(turn, option.id)
                                }
                              >
                                Chọn mục đích: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {turn.status !== 'cancelled' &&
                      turn.result.draft.candidateGoals &&
                      turn.result.draft.candidateGoals.length > 0 && (
                        <div className="phase2-actions">
                          {turn.result.draft.candidateGoals.map(
                            /** Renders one selectable goal option for an ambiguous draft. @param option Goal option. @returns Selection button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className={
                                  turn.result?.kind === 'draft' &&
                                  turn.result.draft.goalId === option.id
                                    ? 'button-primary'
                                    : 'button-secondary'
                                }
                                disabled={
                                  turn.status !== 'ready' || busy || isExpired
                                }
                                onClick={
                                  /** Picks the selected savings goal for this draft. @returns No value. */ () =>
                                    onPickDraftGoal(turn, option.id)
                                }
                              >
                                Chọn mục tiêu: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {turn.error && <p role="alert">{turn.error}</p>}
                    {turn.status === 'cancelled' ? (
                      <p role="status">
                        <span className="phase2-badge phase2-badge--closed">
                          Đã hủy
                        </span>
                      </p>
                    ) : (
                      <>
                        <p role="status">
                          {turn.status === 'saved'
                            ? 'Đã ghi giao dịch'
                            : isExpired
                              ? 'Nháp hóa đơn đã hết hạn (quá 24 giờ)'
                              : 'Chưa ghi vào sổ'}
                        </p>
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
                      </>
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
                {turn.result.kind === 'answer' &&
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
                  )}
                {turn.result.kind === 'clarify' && (
                  <>
                    {turn.result.candidateWallets &&
                      turn.result.candidateWallets.length > 0 && (
                        <div className="phase2-actions">
                          {turn.result.candidateWallets.map(
                            /** Renders one wallet candidate chip for clarify turns. @param option Wallet option. @returns Candidate button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className="button-secondary"
                                disabled={busy}
                                onClick={
                                  /** Rewrites composer with chosen wallet name without sending. @returns Nothing. */ () =>
                                    onPickClarifyCandidate(
                                      turn.text,
                                      (turn.result?.kind === 'clarify'
                                        ? (turn.result.candidateWallets ?? [])
                                        : []
                                      ).map(
                                        /** Extracts option name. @param item Option. @returns Name. */ (
                                          item,
                                        ) => item.name,
                                      ),
                                      option.name,
                                    )
                                }
                              >
                                Chọn ví: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {turn.result.candidatePurposes &&
                      turn.result.candidatePurposes.length > 0 && (
                        <div className="phase2-actions">
                          {turn.result.candidatePurposes.map(
                            /** Renders one purpose candidate chip for clarify turns. @param option Purpose option. @returns Candidate button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className="button-secondary"
                                disabled={busy}
                                onClick={
                                  /** Rewrites composer with chosen purpose name without sending. @returns Nothing. */ () =>
                                    onPickClarifyCandidate(
                                      turn.text,
                                      (turn.result?.kind === 'clarify'
                                        ? (turn.result.candidatePurposes ?? [])
                                        : []
                                      ).map(
                                        /** Extracts option name. @param item Option. @returns Name. */ (
                                          item,
                                        ) => item.name,
                                      ),
                                      option.name,
                                    )
                                }
                              >
                                Chọn mục đích: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {turn.result.candidateGoals &&
                      turn.result.candidateGoals.length > 0 && (
                        <div className="phase2-actions">
                          {turn.result.candidateGoals.map(
                            /** Renders one goal candidate chip for clarify turns. @param option Goal option. @returns Candidate button. */ (
                              option,
                            ) => (
                              <button
                                key={option.id}
                                type="button"
                                className="button-secondary"
                                disabled={busy}
                                onClick={
                                  /** Rewrites composer with chosen goal name without sending. @returns Nothing. */ () =>
                                    onPickClarifyCandidate(
                                      turn.text,
                                      (turn.result?.kind === 'clarify'
                                        ? (turn.result.candidateGoals ?? [])
                                        : []
                                      ).map(
                                        /** Extracts option name. @param item Option. @returns Name. */ (
                                          item,
                                        ) => item.name,
                                      ),
                                      option.name,
                                    )
                                }
                              >
                                Chọn mục tiêu: {option.name}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    {onOpenManual && (
                      <button
                        className="button-secondary"
                        onClick={onOpenManual}
                      >
                        Nhập giao dịch thủ công
                      </button>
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
