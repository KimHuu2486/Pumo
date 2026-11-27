/** Purpose: Render a single user/assistant Pumi conversation turn including drafts, comparisons, facts and retries. */
import type { JSX } from 'react';
import type { LedgerState } from '../../app/models/index';
import type { PumiComparisonState, PumiTurn } from './pumi-chat-context';
import { PumiComparison } from './PumiComparison';
import { PumiFactsCard } from './PumiFactsCard';

interface PumiTurnCardProps {
  turn: PumiTurn;
  ledger: LedgerState;
  token: string;
  busy: boolean;
  nowMs: number;
  onRetry: (turn: PumiTurn) => void;
  onEditDraft: (turnId: string) => void;
  onCancelDraft: (turn: PumiTurn) => void;
  onPickDraftSource: (turn: PumiTurn, sourceId: string) => void;
  onUpdateComparison: (turnId: string, nextState: PumiComparisonState) => void;
  onUsageUpdate: (usage: number) => void;
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
}

/** Renders one conversational exchange between the user and Pumi.
 * @param props Turn state, ledger snapshot and interactive callbacks.
 * @returns Turn pair JSX element.
 */
export function PumiTurnCard({
  turn,
  ledger,
  token,
  busy,
  nowMs,
  onRetry,
  onEditDraft,
  onCancelDraft,
  onPickDraftSource,
  onUpdateComparison,
  onUsageUpdate,
  onOpenBudget,
  onOpenManual,
}: PumiTurnCardProps): JSX.Element {
  const isExpired =
    turn.result?.kind === 'draft' &&
    Boolean(
      turn.result.draft.expiresAt &&
      Date.parse(turn.result.draft.expiresAt) <= nowMs,
    );

  return (
    <div className="pumi-turn">
      <div className="pumi-message pumi-message--user">
        <span className="sr-only">Bạn: </span>
        {turn.text}
      </div>
      <div className="pumi-message pumi-message--assistant pumi-answer">
        <strong>Pumi</strong>
        {turn.status === 'pending' ? (
          <p role="status">Đang xử lý…</p>
        ) : turn.status === 'failed' ? (
          <>
            <p role="alert">{turn.error}</p>
            <button
              className="button-secondary"
              disabled={busy}
              onClick={
                /** Retries the same usage identity. @returns No value. */ () =>
                  onRetry(turn)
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
                <div className="pumi-draft">
                  <h2>Giao dịch nháp</h2>
                  <p>
                    {!turn.result.draft.type
                      ? 'Chưa xác định loại Thu/Chi · '
                      : ''}
                    {turn.result.draft.amount > 0
                      ? `${turn.result.draft.amount.toLocaleString('vi-VN')} ₫`
                      : 'Chưa xác định số tiền'}{' '}
                    · {turn.result.draft.note} · {turn.result.draft.date}
                  </p>
                  {turn.result.draft.candidateSources &&
                    turn.result.draft.candidateSources.length > 1 && (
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
                  <p role="status">
                    {turn.status === 'saved'
                      ? 'Đã ghi giao dịch'
                      : turn.status === 'cancelled'
                        ? 'Đã hủy nháp'
                        : isExpired
                          ? 'Nháp hóa đơn đã hết hạn (quá 24 giờ)'
                          : 'Chưa ghi vào sổ'}
                  </p>
                  <div className="phase2-actions">
                    <button
                      className="button-primary"
                      disabled={turn.status !== 'ready' || busy || isExpired}
                      onClick={
                        /** Opens shared validation and explicit confirmation modal. @returns No value. */ () =>
                          onEditDraft(turn.id)
                      }
                    >
                      Kiểm tra và xác nhận
                    </button>
                    <button
                      className="button-secondary"
                      disabled={turn.status !== 'ready' || busy}
                      onClick={
                        /** Discards only this draft. @returns No value. */ () =>
                          onCancelDraft(turn)
                      }
                    >
                      Hủy nháp
                    </button>
                  </div>
                </div>
              )}
              {turn.result.kind === 'compare' && (
                <PumiComparison
                  ledger={ledger}
                  result={turn.result}
                  token={token}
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
                    /** Retains comparison edits with the conversation across route changes. @param patch Updated controls or result. @returns No value. */ (
                      patch,
                    ) => {
                      if (turn.result?.kind === 'compare') {
                        onUpdateComparison(turn.id, {
                          first: turn.result.first,
                          second: turn.result.second,
                          comparisonPurpose: turn.result.purposeId ?? '',
                          comparisonSource: turn.result.sourceId ?? '',
                          scopeLabel: turn.result.scopeLabel ?? '',
                          comparison: '',
                          compareFacts: turn.result.compareFacts,
                          error: '',
                          ...turn.comparisonState,
                          ...patch,
                        });
                      }
                    }
                  }
                />
              )}
              {turn.result.kind === 'answer' && (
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
                      /** Opens existing editable allocation flow. @returns No value. */ () => {
                        if (
                          turn.result?.kind === 'answer' &&
                          turn.result.allocation
                        ) {
                          onOpenBudget(turn.result.allocation);
                        }
                      }
                    }
                  >
                    Mở Phân bổ để kiểm tra
                  </button>
                )}
              {turn.result.kind === 'clarify' && onOpenManual && (
                <button className="button-secondary" onClick={onOpenManual}>
                  Nhập giao dịch thủ công
                </button>
              )}
            </>
          )
        )}
      </div>
    </div>
  );
}
