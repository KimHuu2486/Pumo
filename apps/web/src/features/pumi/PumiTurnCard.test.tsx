/** Purpose: Verify PumiTurnCard only renders the manual entry button when clarification is tied to candidates, missing fields, or a receipt. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from '../../app/data/demo-fixture';
import { createLedger } from '../../app/models/prototype-ledger';
import type { PumiTurn } from './pumi-chat-context';
import { PumiTurnCard } from './PumiTurnCard';

/** Builds a minimal clarify turn for static markup assertions. @param overrides Fields to override. @returns PumiTurn fixture. */
function makeClarifyTurn(overrides: Partial<PumiTurn> = {}): PumiTurn {
  return {
    id: 'turn-1',
    text: 'bạn làm được gì',
    status: 'ready',
    operationId: 'op-1',
    fingerprint: 'fp-1',
    kind: 'text',
    result: {
      kind: 'clarify',
      message: 'Mình là Pumi — trợ lý tài chính của Pumo.',
    },
    ...overrides,
  };
}

/** Renders PumiTurnCard with stub handlers. @param turn Turn to render. @returns Static HTML markup. */
function renderCard(turn: PumiTurn): string {
  const ledger = createLedger(createDemoFixture());
  return renderToStaticMarkup(
    <PumiTurnCard
      turn={turn}
      isExpired={false}
      busy={false}
      ledger={ledger}
      token=""
      onRetry={vi.fn()}
      onEditDraft={vi.fn()}
      onCancelDraft={vi.fn()}
      onPickDraftTarget={vi.fn()}
      onPickClarifyCandidate={vi.fn()}
      onComparisonChange={vi.fn()}
      onUsageUpdate={vi.fn()}
      onUnauthorized={vi.fn()}
      onOpenManual={vi.fn()}
      onOpenBudget={vi.fn()}
    />,
  );
}

describe(
  'PumiTurnCard clarify actions',
  /** Groups clarify action assertions. @returns No value. */ () => {
    it(
      'groups plain bullets and highlights amounts without interpreting markup',
      /** Check text safety and adjacent monetary rows. @returns Nothing. */ () => {
        const html = renderCard(
          makeClarifyTurn({
            result: {
              kind: 'answer',
              message:
                'Tuần qua (01/11/2026–07/11/2026)\n- Chi 30.000 ₫\n• Thu +100.000 ₫\n\n<img src=x>',
            },
          }),
        );
        expect(html).toContain(
          '<ul><li>Chi <strong class="pumi-reply-amount">30.000 ₫</strong></li><li>Thu <strong class="pumi-reply-amount">+100.000 ₫</strong></li></ul>',
        );
        expect(html).toContain(
          '<span class="pumi-reply-range">(01/11/2026–07/11/2026)</span>',
        );
        expect(html).toContain('<p>&lt;img src=x&gt;</p>');
      },
    );

    it(
      'hides wallet chips and manual entry for conversational clarify replies',
      /** Ensures general clarify replies stay clean. @returns No value. */ () => {
        const html = renderCard(makeClarifyTurn());
        expect(html).toContain('Mình là Pumi');
        expect(html).not.toContain('Chọn ví');
        expect(html).not.toContain('Nhập giao dịch thủ công');
      },
    );

    it(
      'shows wallet chips and manual entry when clarify lists candidates',
      /** Ensures ambiguous entity replies keep actions. @returns No value. */ () => {
        const html = renderCard(
          makeClarifyTurn({
            text: 'Ví nào còn tiền',
            result: {
              kind: 'clarify',
              message: 'Bạn muốn xem ví nào?',
              candidateWallets: [
                { id: 'w-1', name: 'Tiền mặt', kind: 'source' },
              ],
            },
          }),
        );
        expect(html).toContain('Chọn ví: Tiền mặt');
        expect(html).toContain('Nhập giao dịch thủ công');
      },
    );

    it(
      'shows manual entry when clarify reports missing fields without candidates',
      /** Ensures missing-field clarifications keep manual fallback. @returns No value. */ () => {
        const html = renderCard(
          makeClarifyTurn({
            text: 'mua một cái gì đó',
            result: {
              kind: 'clarify',
              message: 'Pumi chưa rõ số tiền trong câu này.',
              missingFields: ['số tiền'],
            },
          }),
        );
        expect(html).toContain('Nhập giao dịch thủ công');
      },
    );

    it(
      'shows manual entry for unreadable receipt clarifications without candidates',
      /** Ensures receipt failures keep manual fallback. @returns No value. */ () => {
        const html = renderCard(
          makeClarifyTurn({
            text: 'Ảnh hóa đơn',
            kind: 'receipt',
            result: {
              kind: 'clarify',
              message: 'Không đọc được một hóa đơn rõ ràng.',
            },
          }),
        );
        expect(html).toContain('Nhập giao dịch thủ công');
      },
    );

    it(
      'wraps the allocation CTA inside pumi-bubble-actions so it stays compact',
      /** Ensures allocation action button is scoped inside pumi-bubble-actions. @returns No value. */ () => {
        const html = renderCard(
          makeClarifyTurn({
            text: 'Gợi ý ngân sách Ăn uống',
            result: {
              kind: 'answer',
              message: 'Có thể bổ sung.',
              canAllocate: true,
              allocation: { purposeId: 'purpose-food', amount: 200000 },
            },
          }),
        );
        expect(html).toContain('pumi-bubble-actions');
        expect(html).toContain('Mở Phân bổ để kiểm tra');
      },
    );
  },
);
