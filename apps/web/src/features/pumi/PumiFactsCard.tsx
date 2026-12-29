/** Purpose: Render read-only financial answer facts and budget suggestion facts inside a Pumi turn. */
import type { JSX } from 'react';
import type {
  ApiPumiAnswerDto,
  ApiPumiSuggestionDto,
} from '../../app/adapters/http/pumi-api';
import { formatDate } from '../../app/domain/dates';

export interface PumiFactsCardProps {
  answerFacts?: ApiPumiAnswerDto;
  suggestionFacts?: ApiPumiSuggestionDto;
}

/** Formats a VND amount with Vietnamese thousands separators.
 * @param value Monetary value in VND.
 * @returns Formatted VND string.
 */
function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} ₫`;
}

/** Renders structured read-only facts cards for Pumi answers and budget suggestions.
 * @param props Structured answer and/or suggestion facts DTOs from Pumi.
 * @returns Cards containing KPI strips, gauges, metadata, and recommendation callouts.
 */
export function PumiFactsCard({
  answerFacts,
  suggestionFacts,
}: PumiFactsCardProps): JSX.Element {
  const hasCashflow =
    answerFacts &&
    ((answerFacts.totalIncomeVnd !== null &&
      answerFacts.totalIncomeVnd !== undefined) ||
      (answerFacts.totalExpenseVnd !== null &&
        answerFacts.totalExpenseVnd !== undefined));

  return (
    <>
      {answerFacts && (
        <section className="pumi-fact-card" aria-label="Dữ kiện tài chính">
          {hasCashflow && (
            <div className="pumi-fact-kpis">
              {answerFacts.totalIncomeVnd !== null &&
                answerFacts.totalIncomeVnd !== undefined && (
                  <div className="pumi-fact-kpi" data-tone="income">
                    <span>Tổng thu</span>
                    <strong>{formatVnd(answerFacts.totalIncomeVnd)}</strong>
                  </div>
                )}
              {answerFacts.totalExpenseVnd !== null &&
                answerFacts.totalExpenseVnd !== undefined && (
                  <div className="pumi-fact-kpi" data-tone="expense">
                    <span>Tổng chi</span>
                    <strong>{formatVnd(answerFacts.totalExpenseVnd)}</strong>
                  </div>
                )}
            </div>
          )}
          {answerFacts.wallets.length > 0 && (
            <ul className="pumi-fact-wallets">
              {answerFacts.wallets.map(
                /** Renders one typed wallet balance or purpose budget summary. @param w Wallet balance fact DTO. @returns Wallet row. */ (
                  w,
                ) => (
                  <li key={w.walletId} className="pumi-fact-wallet-row">
                    <div className="pumi-fact-wallet-head">
                      <span>{w.name}</span>
                      {w.isUnknown ? (
                        <span className="pumi-fact-status">
                          Chưa rõ ({w.statusNote ?? 'chờ đối soát'})
                        </span>
                      ) : w.walletKind === 'purpose' ? (
                        <strong>{formatVnd(w.remainingVnd ?? 0)}</strong>
                      ) : (
                        <strong>{formatVnd(w.balanceVnd ?? 0)}</strong>
                      )}
                    </div>
                    {!w.isUnknown && w.walletKind === 'purpose' && (
                      <div className="pumi-suggestion-meta">
                        <span>
                          Thực cấp{' '}
                          <strong>{formatVnd(w.allocatedVnd ?? 0)}</strong>
                        </span>
                        <span>
                          Đã chi <strong>{formatVnd(w.spentVnd ?? 0)}</strong>
                        </span>
                        <span>
                          Còn lại{' '}
                          <strong>{formatVnd(w.remainingVnd ?? 0)}</strong>
                        </span>
                      </div>
                    )}
                  </li>
                ),
              )}
            </ul>
          )}
          <dl className="pumi-facts">
            <dt>Phạm vi</dt>
            <dd>{answerFacts.scopeLabel}</dd>
            {answerFacts.startOn &&
              answerFacts.endOnInclusive &&
              (answerFacts.wallets.length === 0 ||
                answerFacts.wallets.some(
                  /** Keeps period labels for scoped purpose balances. @param wallet Wallet result. @returns Whether it is a purpose. */
                  (wallet) => wallet.walletKind === 'purpose',
                )) && (
                <>
                  <dt>Kỳ thống kê</dt>
                  <dd>
                    {formatDate(answerFacts.startOn)} –{' '}
                    {formatDate(answerFacts.endOnInclusive)}
                  </dd>
                </>
              )}
            {answerFacts.hasUnknownData && (
              <>
                <dt>Trạng thái dữ liệu</dt>
                <dd>
                  {answerFacts.unknownReason ?? 'Dữ liệu chưa xác nhận đầy đủ'}
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
      {suggestionFacts && (
        <section
          className="pumi-suggestion-card"
          aria-label="Dữ kiện gợi ý ngân sách"
        >
          {suggestionFacts.lines.length > 0 && (
            <ul className="pumi-suggestion-lines">
              {suggestionFacts.lines.map(
                /** Renders one purpose budget gauge with allocated, spent, and remaining figures. @param line Budget line DTO. @returns Purpose gauge row. */ (
                  line,
                ) => {
                  const pct =
                    line.allocatedVnd > 0
                      ? (line.spentVnd / line.allocatedVnd) * 100
                      : line.spentVnd > 0
                        ? 100
                        : 0;
                  const tone =
                    line.remainingVnd < 0
                      ? 'over'
                      : pct >= 85
                        ? 'warn'
                        : 'normal';
                  return (
                    <li
                      key={line.purposeId}
                      className="pumi-suggestion-line"
                      data-tone={tone}
                    >
                      <div className="pumi-suggestion-line-head">
                        <strong>{line.name}</strong>
                        <span className="pumi-suggestion-pill" data-tone={tone}>
                          {line.remainingVnd < 0
                            ? `Vượt ${formatVnd(Math.abs(line.remainingVnd))}`
                            : `Còn ${formatVnd(line.remainingVnd)}`}
                        </span>
                      </div>
                      <div className="pumi-suggestion-bar" aria-hidden="true">
                        <i
                          style={{
                            width: `${Math.max(0, Math.min(100, pct))}%`,
                          }}
                        />
                      </div>
                      <div className="pumi-suggestion-meta">
                        <span>
                          Thực cấp{' '}
                          <strong>{formatVnd(line.allocatedVnd)}</strong>
                        </span>
                        <span>
                          Đã chi <strong>{formatVnd(line.spentVnd)}</strong>
                        </span>
                        <span>
                          Còn lại{' '}
                          <strong>{formatVnd(line.remainingVnd)}</strong>
                        </span>
                      </div>
                    </li>
                  );
                },
              )}
            </ul>
          )}
          <dl className="pumi-facts">
            {suggestionFacts.periodStart && suggestionFacts.periodEnd && (
              <>
                <dt>Kỳ ngân sách</dt>
                <dd>
                  {formatDate(suggestionFacts.periodStart)} –{' '}
                  {formatDate(suggestionFacts.periodEnd)}
                </dd>
              </>
            )}
            <dt>Chưa phân bổ khả dụng</dt>
            <dd>{formatVnd(suggestionFacts.availableUnallocatedVnd)}</dd>
            <dt>Số dư xác nhận</dt>
            <dd>{formatVnd(suggestionFacts.confirmedBalanceVnd)}</dd>
            {suggestionFacts.shortfallVnd > 0 && (
              <>
                <dt>Thiếu hụt</dt>
                <dd>{formatVnd(suggestionFacts.shortfallVnd)}</dd>
              </>
            )}
          </dl>
          <div
            className="pumi-suggestion-callout"
            data-tone={suggestionFacts.canApply ? 'apply' : 'muted'}
          >
            {suggestionFacts.canApply && suggestionFacts.suggestedAmountVnd ? (
              <>
                <strong>
                  Đề xuất{' '}
                  {suggestionFacts.actionKind === 'transfer'
                    ? 'điều chuyển'
                    : 'phân bổ'}{' '}
                  +{formatVnd(suggestionFacts.suggestedAmountVnd)}
                </strong>
                <span>
                  {suggestionFacts.fromPurposeName
                    ? `Từ ${suggestionFacts.fromPurposeName}`
                    : 'Từ tiền chưa phân bổ'}
                  {suggestionFacts.targetPurposeName
                    ? ` → ${suggestionFacts.targetPurposeName}`
                    : ''}
                </span>
              </>
            ) : (
              <>
                <strong>Chưa đủ điều kiện đề xuất</strong>
                <span>{suggestionFacts.basis}</span>
              </>
            )}
          </div>
        </section>
      )}
    </>
  );
}
