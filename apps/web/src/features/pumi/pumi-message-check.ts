/** Purpose: Refuse a Pumi sentence that openly contradicts the typed figures of the same response. */
import type { ApiPumiAssistantResponseDto } from '../../app/adapters/http/pumi-api';

const AMOUNT = String.raw`([+\-−]?[\d.]+)\s*₫`;
const FILLER = String.raw`(?:\s+(?:của bạn|là|được|khoảng))*\s*:?\s*`;

/** Reads every amount that directly follows a label.
 * @param text Sentence to read.
 * @param label Regular expression source of the label.
 * @returns Signed VND amounts in reading order.
 */
function amountsAfter(text: string, label: string): number[] {
  return [
    ...text.matchAll(new RegExp(`(?:${label})${FILLER}${AMOUNT}`, 'giu')),
  ].map(
    /** Parses one Vietnamese amount. @param match Label match. @returns Signed amount. */ (
      match,
    ) => Number(match[1]!.replaceAll('.', '').replace('−', '-')),
  );
}

/** Converts a typed date to the notation used in sentences.
 * @param iso Calendar date YYYY-MM-DD.
 * @returns Date as dd/MM/yyyy.
 */
function viDate(iso: string): string {
  return iso.slice(0, 10).split('-').reverse().join('/');
}

/** Checks whether the sentence states a period that none of the typed periods matches.
 * @param text Sentence to read.
 * @param periods Typed periods as start and inclusive end.
 * @returns True when every stated period is wrong.
 */
function statesOtherPeriod(text: string, periods: [string, string][]): boolean {
  const known = periods.map(
    /** Formats one typed period. @param period Start and end. @returns Comparable key. */ ([
      from,
      to,
    ]) => `${viDate(from)}|${viDate(to)}`,
  );
  const stated = [
    ...text.matchAll(
      /(\d{2}\/\d{2}\/\d{4})\s*(?:–|-|đến)\s*(\d{2}\/\d{2}\/\d{4})/gu,
    ),
  ];
  return (
    stated.length > 0 &&
    !stated.some(
      /** Finds a correct period. @param match Stated period. @returns Match flag. */ (
        match,
      ) => known.includes(`${match[1]}|${match[2]}`),
    )
  );
}

/** Checks whether amounts were stated and all of them differ from the typed one.
 * @param stated Amounts read from the sentence.
 * @param typed Authoritative amount.
 * @returns True for a contradiction.
 */
function differs(stated: number[], typed: number): boolean {
  return stated.length > 0 && !stated.includes(typed);
}

/** Looks for an open contradiction between the sentence and the typed payload.
 * Sentences may cite figures of other tools, so an unknown figure alone is not a contradiction.
 * @param response Backend assistant response.
 * @returns True when the caller must build the sentence from the typed payload.
 */
function contradictsTypedFigures(
  response: ApiPumiAssistantResponseDto,
): boolean {
  const text = (response.message ?? '').normalize('NFC');
  const { answer, compare, suggestion } = response;

  if (answer && (answer.totalIncomeVnd ?? answer.totalExpenseVnd) !== null) {
    const income = answer.totalIncomeVnd ?? 0;
    const expense = answer.totalExpenseVnd ?? 0;
    const statedIncome = amountsAfter(text, 'tổng thu(?: nhập)?|tiền vào');
    const statedExpense = amountsAfter(text, 'tổng chi(?: tiêu)?|tiền ra');
    if (
      differs(statedIncome, income) ||
      // Alone, "tổng chi" may describe one wallet or one day of a longer answer.
      (differs(statedExpense, expense) &&
        (statedIncome.length > 0 || statedExpense.includes(income))) ||
      (answer.startOn !== null &&
        answer.endOnInclusive !== null &&
        statesOtherPeriod(text, [[answer.startOn, answer.endOnInclusive]]))
    )
      return true;
  }

  for (const wallet of answer?.wallets ?? []) {
    if (wallet.walletKind !== 'purpose' || wallet.isUnknown) continue;
    const allocated = wallet.allocatedVnd ?? 0;
    const spent = wallet.spentVnd ?? 0;
    const left = [wallet.remainingVnd ?? 0, allocated - spent];
    const clause = text
      .split(/[.;!?](?=\s|$)/u)
      .find(
        /** Finds the clause about this wallet. @param part Clause. @returns Match flag. */ (
          part,
        ) => part.includes(wallet.name),
      );
    if (!clause) continue;
    const statedSpent = amountsAfter(clause, 'đã chi');
    const statedLeft = amountsAfter(clause, 'còn(?: lại)?');
    // Only figures of this wallet under the wrong label count as a contradiction.
    if (
      (differs(statedSpent, spent) &&
        (statedSpent.includes(allocated) || statedSpent.includes(left[0]!))) ||
      (statedLeft.length > 0 &&
        !statedLeft.some(
          /** Accepts either definition of the remaining amount. @param value Stated amount. @returns Match flag. */ (
            value,
          ) => left.includes(value),
        ) &&
        (statedLeft.includes(allocated) || statedLeft.includes(spent)))
    )
      return true;
  }

  if (compare) {
    const difference = compare.differenceVnd;
    const [wrongWay, size] = [
      difference > 0 ? 'giảm|ít hơn' : 'tăng|nhiều hơn',
      Math.abs(difference),
    ];
    if (
      differs(
        amountsAfter(text, 'kỳ đầu[^.;₫]*?chi'),
        compare.firstExpenseVnd,
      ) ||
      differs(
        amountsAfter(text, 'kỳ sau[^.;₫]*?chi'),
        compare.secondExpenseVnd,
      ) ||
      amountsAfter(text, 'chênh lệch').some(
        /** Compares the stated difference, whose sign may be left out. @param value Stated amount. @returns Mismatch flag. */ (
          value,
        ) => value !== difference && value !== size,
      ) ||
      (size > 0 && amountsAfter(text, wrongWay).includes(size)) ||
      statesOtherPeriod(text, [
        [compare.firstFrom, compare.firstTo],
        [compare.secondFrom, compare.secondTo],
      ])
    )
      return true;
  }

  return Boolean(
    suggestion?.canApply &&
    suggestion.suggestedAmountVnd !== null &&
    differs(amountsAfter(text, 'điều chỉnh'), suggestion.suggestedAmountVnd),
  );
}

/** Returns the backend sentence, or nothing when it is blank or contradicts the typed payload.
 * The backend already checks its own sentence. This keeps a wrong one off the screen whichever flags are on.
 * @param response Backend assistant response.
 * @returns Sentence to show, or an empty string when the caller must format the typed payload.
 */
export function checkedMessage(response: ApiPumiAssistantResponseDto): string {
  return contradictsTypedFigures(response)
    ? ''
    : (response.message?.trim() ?? '');
}
