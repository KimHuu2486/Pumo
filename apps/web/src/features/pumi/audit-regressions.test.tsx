/** Purpose: Regression tests for whole-repo audit fixes in Web Frontend. */
// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { filterLedgerTransactions } from '../../app/domain/phase2-selectors';
import {
  clearAllStoredPumiChats,
  pumiChatStorageKey,
} from './pumi-chat-context';
import { PumiProjection } from './PumiVisualCharts';

describe(
  'audit web regressions',
  /** Groups Web audit regression tests. @returns Nothing. */ () => {
    it(
      'clearAllStoredPumiChats removes every other user chat key and preserves keepStorageKey',
      /** Verifies cross-account Pumi session cleanup. @returns Nothing. */ () => {
        window.sessionStorage.clear();
        window.sessionStorage.setItem(pumiChatStorageKey('user-a'), '{"a":1}');
        window.sessionStorage.setItem(pumiChatStorageKey('user-b'), '{"b":2}');
        window.sessionStorage.setItem('unrelated.key', 'keep');

        clearAllStoredPumiChats('user-b');
        expect(
          window.sessionStorage.getItem(pumiChatStorageKey('user-a')),
        ).toBeNull();
        expect(
          window.sessionStorage.getItem(pumiChatStorageKey('user-b')),
        ).toBe('{"b":2}');
        expect(window.sessionStorage.getItem('unrelated.key')).toBe('keep');

        clearAllStoredPumiChats();
        expect(
          window.sessionStorage.getItem(pumiChatStorageKey('user-b')),
        ).toBeNull();
        expect(window.sessionStorage.getItem('unrelated.key')).toBe('keep');
      },
    );

    it(
      'PumiProjection renders cleanly with a single data point',
      /** Verifies day-1 single-point projection does not crash. @returns Nothing. */ () => {
        const html = renderToStaticMarkup(
          <PumiProjection
            visual={{
              kind: 'projection',
              title: 'Dự báo kỳ',
              unit: 'VND',
              total: 5_000_000,
              projection: {
                from: '2026-05-01',
                today: '2026-05-01',
                until: '2026-05-31',
                value: 3_000_000,
                exceedOn: null,
              },
              items: [{ label: '01/05', value: 100_000 }],
            }}
            colorOf={
              /** Returns a fixed test color. @returns Hex color string. */ () =>
                '#00583b'
            }
          />,
        );
        expect(html).toContain('01/05');
      },
    );

    it(
      'filterLedgerTransactions with purposeId unassigned includes confirmed uncategorized expenses',
      /** Verifies unassigned filter includes confirmed expenses without purpose or goal. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const activeSource = state.sources.find(
          /** Checks whether source is active. @param s Source wallet. @returns Match flag. */ (
            s,
          ) => s.status === 'active',
        );
        if (!activeSource) throw new Error('Expected active source');
        const uncategorized = {
          id: 'tx-audit-unassigned',
          sourceId: activeSource.id,
          purposeId: '',
          type: 'expense' as const,
          amount: 123_000,
          occurredAt: '2026-11-02T10:00:00+07:00',
          sequence: 9999,
          internal: false,
          note: 'Mua đồ chưa gắn mục đích',
          origin: 'manual' as const,
          classification: 'confirmed' as const,
        };
        const next = {
          ...state,
          transactions: [uncategorized, ...state.transactions],
        };
        const matched = filterLedgerTransactions(next, {
          from: '2026-11-01',
          to: '2026-11-30',
          purposeId: 'unassigned',
        });
        expect(
          matched.some(
            /** Checks matching transaction ID. @param tx Transaction row. @returns Match flag. */ (
              tx,
            ) => tx.id === uncategorized.id,
          ),
        ).toBe(true);
        expect(
          matched.every(
            /** Checks expense has no purpose or goal. @param tx Transaction row. @returns Match flag. */ (
              tx,
            ) => tx.type === 'expense' && !tx.purposeId && !tx.goalId,
          ),
        ).toBe(true);
      },
    );
  },
);
