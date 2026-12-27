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

/** Renders structured read-only facts tables for Pumi answers and budget suggestions.
 * @param props Structured answer and/or suggestion facts DTOs from Pumi.
 * @returns Definition lists for whichever fact payloads are present.
 */
export function PumiFactsCard({
  answerFacts,
  suggestionFacts,
}: PumiFactsCardProps): JSX.Element {
  return (
    <>
      {answerFacts && (
        <dl className="pumi-facts" aria-label="Dữ kiện tài chính">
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
          {answerFacts.totalIncomeVnd !== null &&
            answerFacts.totalIncomeVnd !== undefined && (
              <>
                <dt>Tổng thu</dt>
                <dd>{answerFacts.totalIncomeVnd.toLocaleString('vi-VN')} ₫</dd>
              </>
            )}
          {answerFacts.totalExpenseVnd !== null &&
            answerFacts.totalExpenseVnd !== undefined && (
              <>
                <dt>Tổng chi</dt>
                <dd>{answerFacts.totalExpenseVnd.toLocaleString('vi-VN')} ₫</dd>
              </>
            )}
          {answerFacts.wallets.map(
            /** Renders typed wallet balance or remaining fact. @param w Wallet balance fact DTO. @returns Definition pair. */ (
              w,
            ) => (
              <div key={w.walletId} className="pumi-fact-wallet">
                <dt>{w.name}</dt>
                <dd>
                  {w.isUnknown
                    ? `Chưa rõ (${w.statusNote ?? 'chờ đối soát'})`
                    : w.walletKind === 'purpose'
                      ? `Thực cấp ${(w.allocatedVnd ?? 0).toLocaleString('vi-VN')} ₫, đã chi ${(w.spentVnd ?? 0).toLocaleString('vi-VN')} ₫, còn lại ${(w.remainingVnd ?? 0).toLocaleString('vi-VN')} ₫`
                      : `${(w.balanceVnd ?? 0).toLocaleString('vi-VN')} ₫`}
                </dd>
              </div>
            ),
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
      )}
      {suggestionFacts && (
        <dl className="pumi-facts" aria-label="Dữ kiện gợi ý ngân sách">
          {suggestionFacts.periodStart && suggestionFacts.periodEnd && (
            <>
              <dt>Kỳ ngân sách</dt>
              <dd>
                {suggestionFacts.periodStart} → {suggestionFacts.periodEnd}
              </dd>
            </>
          )}
          <dt>Số dư xác nhận</dt>
          <dd>
            {suggestionFacts.confirmedBalanceVnd.toLocaleString('vi-VN')} ₫
          </dd>
          <dt>Chưa phân bổ khả dụng</dt>
          <dd>
            {suggestionFacts.availableUnallocatedVnd.toLocaleString('vi-VN')} ₫
          </dd>
          {suggestionFacts.shortfallVnd > 0 && (
            <>
              <dt>Thiếu hụt</dt>
              <dd>{suggestionFacts.shortfallVnd.toLocaleString('vi-VN')} ₫</dd>
            </>
          )}
          <dt>Đề xuất áp dụng</dt>
          <dd>
            {suggestionFacts.canApply && suggestionFacts.suggestedAmountVnd
              ? `${suggestionFacts.actionKind === 'transfer' ? 'Điều chuyển' : 'Phân bổ'} ${suggestionFacts.suggestedAmountVnd.toLocaleString('vi-VN')} ₫${suggestionFacts.fromPurposeName ? ` từ ${suggestionFacts.fromPurposeName}` : ''} sang ${suggestionFacts.targetPurposeName ?? ''}`
              : `Không áp dụng (${suggestionFacts.basis})`}
          </dd>
        </dl>
      )}
    </>
  );
}
