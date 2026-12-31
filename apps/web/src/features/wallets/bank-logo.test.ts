/** Purpose: Verify bank name matching, local assets and custom icon fallbacks. */
import { expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { bankLogo, bankInitials } from './bank-logo';
import logos from './bank-logos.json';
const bank = {
  ...createPhase2Ledger().sources[0]!,
  sourceType: 'bank' as const,
  icon: 'bank',
};
it(
  'resolves every registered alias to a unique filename and text fallback',
  /** Check the entire catalog for ambiguous names and broken paths. @returns Nothing. */ () => {
    for (const [file, names] of Object.entries(logos)) {
      expect(bankInitials(file)).toMatch(/^[A-Z0-9]{1,4}$/);
      for (const name of names)
        expect(bankLogo({ ...bank, name }), name).toBe(file);
    }
  },
);
it(
  'recognizes SePay labels and respects custom icons and unrelated wallets',
  /** Check decorated names and exact match boundaries. @returns Nothing. */ () => {
    expect(bankLogo({ ...bank, name: 'Ngân hàng TMCP Quân Đội · 1234' })).toBe(
      'mb.ico',
    );
    expect(bankLogo({ ...bank, name: 'mb bank' })).toBe('mb.ico');
    expect(bankLogo({ ...bank, name: 'MBV' })).toBe('970414.png');
    expect(bankLogo({ ...bank, name: 'MB', icon: 'travel' })).toBeUndefined();
    expect(
      bankLogo({ ...bank, name: 'MB', sourceType: 'cash' }),
    ).toBeUndefined();
    expect(bankLogo({ ...bank, name: 'MB cá nhân' })).toBeUndefined();
  },
);

it(
  'recognizes electronic wallets separately from bank accounts',
  /** Verify aliases and category boundaries. @returns Nothing. */ () => {
    for (const name of [
      'MoMo',
      'ZaloPay',
      'ShopeePay',
      'VNPAY',
      'ViettelMoney',
      'VNPTMoney',
    ]) {
      const file = bankLogo({
        ...bank,
        name: 'Ví ' + name,
        sourceType: 'ewallet',
        icon: 'ewallet',
      });
      expect(file).toBe(name.toLowerCase() + '.png');
      expect(bankInitials(file!)).toHaveLength(2);
      expect(bankLogo({ ...bank, name })).toBeUndefined();
    }
  },
);
