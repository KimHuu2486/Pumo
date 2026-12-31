/** Purpose: Test suggest-only classification rule matching, validation, keyword extraction and unused purpose checks. */
import { describe, expect, it } from 'vitest';
import { createPhase2Ledger } from '../data/phase2-fixture';
import {
  isUnusedPurposeWallet,
  matchClassificationRule,
  suggestRulePattern,
  validateRulePattern,
} from './classification-rules';

describe(
  'classification rules',
  /** Verifies pattern validation, keyword suggestion and longest-match rule selection. @returns Nothing. */ () => {
    it(
      'rejects short or overly generic banking tokens',
      /** Checks blocked noise patterns. @returns Nothing. */ () => {
        for (const bad of ['ab', 'QR', 'CHUYEN TIEN', 'momo', '  ']) {
          expect(
            /** Runs validator expecting error. @returns Validation output. */ () =>
              validateRulePattern(bad),
          ).toThrow();
        }
        expect(validateRulePattern('  Highlands   Coffee ')).toEqual({
          clean: 'Highlands Coffee',
          normalized: 'HIGHLANDS COFFEE',
        });
      },
    );

    it(
      'strips bank reference noise when suggesting an editable keyword',
      /** Checks bank prefix and reference stripping. @returns Nothing. */ () => {
        expect(
          suggestRulePattern('MBVCB.892341.GRABFOOD thanh toan don hang'),
        ).toBe('GRABFOOD thanh toan');
        expect(suggestRulePattern('QR 123456789')).toBe('');
      },
    );

    it(
      'picks the longest matching active expense rule without touching income',
      /** Checks rule matching precedence. @returns Nothing. */ () => {
        const rules = [
          {
            id: 'r1',
            pattern: 'GRAB',
            isExpense: true,
            purposeId: 'transport',
            createdAt: '2026-11-01T00:00:00+07:00',
          },
          {
            id: 'r2',
            pattern: 'GRABFOOD',
            isExpense: true,
            purposeId: 'food',
            createdAt: '2026-11-02T00:00:00+07:00',
          },
        ];
        const active = new Set(['food', 'transport']);
        expect(
          matchClassificationRule(
            rules,
            { type: 'expense', note: 'MBVCB.123.GRABFOOD HCM' },
            active,
          )?.purposeId,
        ).toBe('food');
        expect(
          matchClassificationRule(
            rules,
            { type: 'income', note: 'GRABFOOD refund' },
            active,
          ),
        ).toBeUndefined();
      },
    );

    it(
      'distinguishes unused purpose wallets from referenced ones',
      /** Checks unused purpose detection. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const usedPurposeId = ledger.transactions.find(
          /** Finds a transaction with a purpose. @param tx Transaction row. @returns Match flag. */ (
            tx,
          ) => Boolean(tx.purposeId),
        )?.purposeId;
        expect(usedPurposeId).toBeTruthy();
        expect(isUnusedPurposeWallet(ledger, usedPurposeId!)).toBe(false);
        expect(isUnusedPurposeWallet(ledger, 'never-used-purpose')).toBe(true);
        expect(
          isUnusedPurposeWallet(
            { ...ledger, hitEntryCap: true },
            'never-used-purpose',
          ),
        ).toBe(false);
        expect(
          isUnusedPurposeWallet(
            {
              ...ledger,
              periodBundles: [
                {
                  periodId: 'old-period',
                  lines: [
                    {
                      purposeId: 'bundled-purpose',
                      allocatedVnd: 0,
                      spentVnd: 50_000,
                      remainingVnd: 0,
                      truncatedSpentVnd: 0,
                    },
                  ],
                },
              ],
            },
            'bundled-purpose',
          ),
        ).toBe(false);
      },
    );

    it(
      'requires token boundaries for short keywords to avoid false positives',
      /** Checks short pattern matching such as ANH vs THANH TOAN. @returns Nothing. */ () => {
        const rules = [
          {
            id: 'r-anh',
            pattern: 'ANH',
            isExpense: true,
            purposeId: 'family',
            createdAt: '2026-11-01T00:00:00+07:00',
          },
          {
            id: 'r-grab',
            pattern: 'GRAB',
            isExpense: true,
            purposeId: 'transport',
            createdAt: '2026-11-01T00:00:00+07:00',
          },
        ];
        const active = new Set(['family', 'transport']);
        expect(
          matchClassificationRule(
            rules,
            { type: 'expense', note: 'THANH TOAN DON HANG' },
            active,
          ),
        ).toBeUndefined();
        expect(
          matchClassificationRule(
            rules,
            { type: 'expense', note: 'CHUYEN TIEN ANH' },
            active,
          )?.purposeId,
        ).toBe('family');
        expect(
          matchClassificationRule(
            rules,
            { type: 'expense', note: 'GRAB FOOD HCM' },
            active,
          )?.purposeId,
        ).toBe('transport');
      },
    );

    it(
      'rejects invisible Unicode format characters',
      /** Ensures zero-width space cannot bypass blocked tokens. @returns Nothing. */ () => {
        expect(
          /** Runs validator expecting error. @returns Validation output. */ () =>
            validateRulePattern('MOMO\u200B'),
        ).toThrow();
      },
    );
  },
);
