/** Purpose: Verify bank name matching, plain text badges and custom icon fallbacks. */
import { expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { walletInitials } from './wallet-initials';
import aliases from './bank-aliases.json';
const bank = {
  ...createPhase2Ledger().sources[0]!,
  sourceType: 'bank' as const,
  icon: 'bank',
};
it(
  'resolves every registered alias to a short text badge',
  /** Check the entire catalog for ambiguous names and invalid text. @returns Nothing. */ () => {
    for (const [label, names] of Object.entries(aliases)) {
      expect(label).toMatch(/^[A-Z0-9]{1,4}$/);
      for (const name of names)
        expect(walletInitials({ ...bank, name }), name).toBe(label);
    }
  },
);
it(
  'recognizes SePay labels and respects custom icons and unrelated wallets',
  /** Check decorated names and exact match boundaries. @returns Nothing. */ () => {
    expect(
      walletInitials({ ...bank, name: 'Ngân hàng TMCP Quân Đội · 1234' }),
    ).toBe('MB');
    expect(walletInitials({ ...bank, name: 'mb bank' })).toBe('MB');
    expect(walletInitials({ ...bank, name: 'MBV' })).toBe('MBV');
    expect(
      walletInitials({ ...bank, name: 'MB', icon: 'travel' }),
    ).toBeUndefined();
    expect(
      walletInitials({ ...bank, name: 'MB', sourceType: 'cash' }),
    ).toBeUndefined();
    expect(walletInitials({ ...bank, name: 'MB cá nhân' })).toBeUndefined();
  },
);

it(
  'recognizes electronic wallets separately from bank accounts',
  /** Verify aliases and category boundaries. @returns Nothing. */ () => {
    for (const [name, expected] of Object.entries({
      MoMo: 'MM',
      ZaloPay: 'ZP',
      ShopeePay: 'SP',
      VNPAY: 'VN',
      ViettelMoney: 'VT',
      VNPTMoney: 'VP',
    })) {
      const label = walletInitials({
        ...bank,
        name: 'Ví ' + name,
        sourceType: 'ewallet',
        icon: 'ewallet',
      });
      expect(label).toBe(expected);
      expect(walletInitials({ ...bank, name })).toBeUndefined();
    }
    expect(
      walletInitials({
        ...bank,
        name: 'Ví MoMo'.normalize('NFD'),
        sourceType: 'ewallet',
        icon: 'ewallet',
      }),
    ).toBe('MM');
  },
);
