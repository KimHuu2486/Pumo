/** Purpose: Verify Pumi facts and sample prompts use Vietnamese dates of the current month. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type {
  ApiPumiAnswerDto,
  ApiPumiSuggestionDto,
} from '../../app/adapters/http/pumi-api';
import { PumiFactsCard } from './PumiFactsCard';
import { buildApiSuggestions } from './pumi-mapper';

it(
  'shows the statistics period as DD/MM/YYYY',
  /** Verifies the rendered period. @returns No value. */ () => {
    const answerFacts = {
      scopeLabel: 'Tất cả ví',
      startOn: '2026-12-01',
      endOnInclusive: '2026-12-31',
      wallets: [],
    } as unknown as ApiPumiAnswerDto;
    expect(
      renderToStaticMarkup(<PumiFactsCard answerFacts={answerFacts} />),
    ).toContain('01/12/2026 – 31/12/2026');
  },
);

it(
  'renders budget suggestion lines, formatted period, and recommendation callout',
  /** Verifies structured suggestion card markup. @returns No value. */ () => {
    const suggestionFacts: ApiPumiSuggestionDto = {
      periodId: 'p-1',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      confirmedBalanceVnd: 3955000,
      availableUnallocatedVnd: 1900000,
      shortfallVnd: 0,
      canApply: true,
      actionKind: 'allocate',
      fromPurposeId: null,
      fromPurposeName: null,
      targetPurposeId: 'purpose-food',
      targetPurposeName: 'Ăn uống',
      suggestedAmountVnd: 200000,
      basis: 'Đủ tiền chưa phân bổ.',
      lines: [
        {
          purposeId: 'purpose-food',
          name: 'Ăn uống',
          allocatedVnd: 1200000,
          spentVnd: 760000,
          remainingVnd: 440000,
          utilizationPercent: 63,
          priority: null,
        },
      ],
    };
    const html = renderToStaticMarkup(
      <PumiFactsCard suggestionFacts={suggestionFacts} />,
    );
    expect(html).toContain('01/11/2026 – 30/11/2026');
    expect(html).toContain('pumi-suggestion-lines');
    expect(html).toContain('Đề xuất phân bổ +200.000 ₫');
    expect(html).toContain('Ăn uống');
  },
);

it.each([
  ['2026-12-01', undefined],
  ['2026-12-02', 'So sánh chi 01–01/12 và 02–02/12'],
  ['2026-11-11', 'So sánh chi 01–05/11 và 06–10/11'],
  ['2027-01-31', 'So sánh chi 01–15/01 và 16–30/01'],
])(
  'compares two equal past ranges of the month on %s',
  /** Verifies the dynamic comparison prompt. @param today Business date. @param expected Expected prompt. @returns No value. */ (
    today,
    expected,
  ) => {
    expect(
      buildApiSuggestions(today).find(
        /** Finds the comparison prompt. @param text Prompt. @returns Match flag. */ (
          text,
        ) => text.startsWith('So sánh'),
      ),
    ).toBe(expected);
  },
);
