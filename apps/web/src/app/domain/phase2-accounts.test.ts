/** Purpose: Verify local identity lifecycle, revocation and moderator boundaries. */
import { describe, expect, it } from 'vitest';
import {
  applyAccount,
  createIdentitySeed,
  resolveAccountSession,
  selectModDirectory,
} from './phase2-accounts';
const NOW = '2026-11-11T11:00:00.000Z';
describe(
  'phase 2 identity lifecycle',
  /** Register independent behavior cases. @returns No value. */ () => {
    it(
      'creates no account before OTP and never persists raw credentials',
      /** Verify registration and password verification. @returns Completion. */ async () => {
        const seed = await createIdentitySeed(NOW);
        const pending = await applyAccount(
          seed,
          {
            type: 'account.register',
            email: 'fresh@example.com',
            password: 'FreshPass!2026',
          },
          { now: NOW },
        );
        expect(pending.error).toBeUndefined();
        expect(pending.identities.accounts).toHaveLength(3);
        expect(JSON.stringify(pending.identities)).not.toContain(
          'FreshPass!2026',
        );
        const confirmed = await applyAccount(
          pending.identities,
          {
            type: 'account.verifyRegistration',
            challengeId: pending.challengeId!,
            code: '246810',
          },
          { now: NOW },
        );
        expect(confirmed.account?.currency).toBe('VND');
        expect(confirmed.account?.role).toBe('user');
        const login = await applyAccount(
          confirmed.identities,
          {
            type: 'account.login',
            email: 'fresh@example.com',
            password: 'FreshPass!2026',
            portal: 'user',
          },
          { now: NOW },
        );
        expect(login.session).toBeDefined();
        expect(
          resolveAccountSession(login.identities, login.session!.token, NOW)
            ?.id,
        ).toBe(confirmed.account?.id);
      },
    );
    it(
      'counts wrong OTP attempts and rejects used, expired and cancelled challenges',
      /** Verify the OTP lifecycle. @returns Completion. */ async () => {
        const seed = await createIdentitySeed(NOW);
        let result = await applyAccount(
          seed,
          {
            type: 'account.register',
            email: 'otp@example.com',
            password: 'FreshPass!2026',
          },
          { now: NOW },
        );
        const id = result.challengeId!;
        for (let attempt = 0; attempt < 3; attempt += 1)
          result = await applyAccount(
            result.identities,
            {
              type: 'account.verifyRegistration',
              challengeId: id,
              code: '000000',
            },
            { now: NOW },
          );
        expect(
          (
            await applyAccount(
              result.identities,
              {
                type: 'account.verifyRegistration',
                challengeId: id,
                code: '246810',
              },
              { now: NOW },
            )
          ).error,
        ).toBeDefined();
        const resent = await applyAccount(
          result.identities,
          { type: 'account.resendOtp', challengeId: id },
          { now: NOW },
        );
        expect(
          (
            await applyAccount(
              resent.identities,
              {
                type: 'account.verifyRegistration',
                challengeId: id,
                code: '246811',
              },
              { now: '2026-11-11T11:06:00Z' },
            )
          ).error,
        ).toBeDefined();
        const cancelled = await applyAccount(
          resent.identities,
          { type: 'account.cancelOtp', challengeId: id },
          { now: NOW },
        );
        expect(
          (
            await applyAccount(
              cancelled.identities,
              {
                type: 'account.verifyRegistration',
                challengeId: id,
                code: '246811',
              },
              { now: NOW },
            )
          ).error,
        ).toBeDefined();
      },
    );
    it(
      'revokes all sessions after reset and hides unknown recovery emails',
      /** Verify recovery privacy and generation checks. @returns Completion. */ async () => {
        const seed = await createIdentitySeed(NOW);
        const login = await applyAccount(
          seed,
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          { now: NOW },
        );
        const known = await applyAccount(
          login.identities,
          { type: 'account.requestRecovery', email: 'kimhuu@example.com' },
          { now: NOW },
        );
        const unknown = await applyAccount(
          login.identities,
          { type: 'account.requestRecovery', email: 'missing@example.com' },
          { now: NOW },
        );
        expect(known.message).toBe(unknown.message);
        const reset = await applyAccount(
          known.identities,
          {
            type: 'account.resetPassword',
            challengeId: known.challengeId!,
            code: '246810',
            password: 'NewPassword!2026',
          },
          { now: NOW },
        );
        expect(
          resolveAccountSession(reset.identities, login.session!.token, NOW),
        ).toBeNull();
        expect(
          (
            await applyAccount(
              reset.identities,
              {
                type: 'account.login',
                email: 'kimhuu@example.com',
                password: 'NewPassword!2026',
                portal: 'user',
              },
              { now: NOW },
            )
          ).session,
        ).toBeDefined();
      },
    );
    it(
      'checks Mod role and commits lock, revocation and audit in the same candidate',
      /** Verify role checks and safe moderator DTOs. @returns Completion. */ async () => {
        const seed = await createIdentitySeed(NOW);
        const user = await applyAccount(
          seed,
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          { now: NOW },
        );
        const denied = await applyAccount(
          user.identities,
          {
            type: 'account.setStatus',
            targetId: 'user-review',
            status: 'locked',
            reason: 'Review',
          },
          { now: NOW, sessionToken: user.session!.token },
        );
        expect(denied.error).toBeDefined();
        const mod = await applyAccount(
          user.identities,
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          { now: NOW },
        );
        const locked = await applyAccount(
          mod.identities,
          {
            type: 'account.setStatus',
            targetId: user.account!.id,
            status: 'locked',
            reason: 'Kiểm tra',
          },
          { now: NOW, sessionToken: mod.session!.token },
        );
        expect(
          resolveAccountSession(locked.identities, user.session!.token, NOW),
        ).toBeNull();
        expect(locked.identities.modActions.at(-1)?.reason).toBe('Kiểm tra');
        expect(
          (
            await applyAccount(
              locked.identities,
              {
                type: 'account.google',
                email: 'kimhuu@example.com',
                outcome: 'confirm',
              },
              { now: NOW },
            )
          ).error,
        ).toBeDefined();
        expect(
          JSON.stringify(selectModDirectory(locked.identities)),
        ).not.toMatch(/password|verifier|token|balance|wallet/);
      },
    );
  },
);
it(
  'invalidates each old resend code and limits sends across fresh requests',
  /** Verify the three deterministic OTP values and rate window. @returns Completion. */ async () => {
    const seed = await createIdentitySeed(NOW);
    let pending = await applyAccount(
      seed,
      {
        type: 'account.register',
        email: 'resend@example.com',
        password: 'FreshPass!2026',
      },
      { now: NOW },
    );
    const challengeId = pending.challengeId!;
    pending = await applyAccount(
      pending.identities,
      { type: 'account.resendOtp', challengeId },
      { now: NOW },
    );
    expect(
      (
        await applyAccount(
          pending.identities,
          { type: 'account.verifyRegistration', challengeId, code: '246810' },
          { now: NOW },
        )
      ).error,
    ).toBeDefined();
    expect(
      (
        await applyAccount(
          pending.identities,
          { type: 'account.verifyRegistration', challengeId, code: '246811' },
          { now: NOW },
        )
      ).account,
    ).toBeDefined();
    pending = await applyAccount(
      pending.identities,
      { type: 'account.resendOtp', challengeId },
      { now: NOW },
    );
    expect(
      (
        await applyAccount(
          pending.identities,
          { type: 'account.verifyRegistration', challengeId, code: '246811' },
          { now: NOW },
        )
      ).error,
    ).toBeDefined();
    expect(
      (
        await applyAccount(
          pending.identities,
          { type: 'account.verifyRegistration', challengeId, code: '246812' },
          { now: NOW },
        )
      ).account,
    ).toBeDefined();
    expect(
      (
        await applyAccount(
          pending.identities,
          { type: 'account.resendOtp', challengeId },
          { now: NOW },
        )
      ).error,
    ).toBeDefined();
    expect(
      (
        await applyAccount(
          pending.identities,
          {
            type: 'account.register',
            email: 'resend@example.com',
            password: 'FreshPass!2026',
          },
          { now: NOW },
        )
      ).error,
    ).toBeDefined();
  },
);
it(
  'preserves the source and denies missing reasons, wrong portals and expired Mod sessions',
  /** Verify command-level guards and immutable candidates. @returns Completion. */ async () => {
    const seed = await createIdentitySeed(NOW);
    const original = JSON.stringify(seed);
    expect(
      (
        await applyAccount(
          seed,
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'mod',
          },
          { now: NOW },
        )
      ).session,
    ).toBeUndefined();
    const mod = await applyAccount(
      seed,
      {
        type: 'account.login',
        email: 'mod@example.com',
        password: 'PumoMod!2026',
        portal: 'mod',
      },
      { now: NOW },
    );
    const invalid = await applyAccount(
      mod.identities,
      {
        type: 'account.setStatus',
        targetId: 'user-review',
        status: 'locked',
        reason: ' ',
      },
      { now: NOW, sessionToken: mod.session!.token },
    );
    expect(invalid.error).toBeDefined();
    expect(invalid.identities.modActions).toHaveLength(0);
    expect(
      invalid.identities.accounts.find(
        /** Locate target. @param account Account row. @returns Match. */ (
          account,
        ) => account.id === 'user-review',
      )?.status,
    ).toBe('active');
    expect(
      (
        await applyAccount(
          mod.identities,
          {
            type: 'account.setStatus',
            targetId: 'user-review',
            status: 'locked',
            reason: 'Review',
          },
          { now: '2026-11-12T11:00:00Z', sessionToken: mod.session!.token },
        )
      ).error,
    ).toBeDefined();
    for (const length of [500, 501]) {
      const result = await applyAccount(
        mod.identities,
        {
          type: 'account.setStatus',
          targetId: 'user-review',
          status: 'locked',
          reason: 'a'.repeat(length),
        },
        { now: NOW, sessionToken: mod.session!.token },
      );

      if (length === 500) {
        expect(result.error).toBeUndefined();
        expect(result.identities.modActions.at(-1)?.reason).toHaveLength(500);
      } else {
        expect(result.error).toBeDefined();
        expect(result.identities.modActions).toHaveLength(0);
      }
    }

    expect(JSON.stringify(seed)).toBe(original);
  },
);
it(
  'atomically handles both alert decisions and preserves profile/password on rejection',
  /** Verify moderator choices and sensitive profile validation. @returns Completion. */ async () => {
    const seed = await createIdentitySeed(NOW);
    const mod = await applyAccount(
      seed,
      {
        type: 'account.login',
        email: 'mod@example.com',
        password: 'PumoMod!2026',
        portal: 'mod',
      },
      { now: NOW },
    );
    const dismissed = await applyAccount(
      mod.identities,
      {
        type: 'account.resolveAlert',
        alertId: 'alert-review',
        decision: 'dismiss',
        reason: 'Đã kiểm tra',
      },
      { now: NOW, sessionToken: mod.session!.token },
    );
    expect(dismissed.identities.alerts[0]?.status).toBe('dismissed');
    expect(
      dismissed.identities.accounts.find(
        /** Locate reviewed User. @param account Account row. @returns Match. */ (
          account,
        ) => account.id === 'user-review',
      )?.status,
    ).toBe('active');
    const locked = await applyAccount(
      mod.identities,
      {
        type: 'account.resolveAlert',
        alertId: 'alert-review',
        decision: 'lock',
        reason: 'Khóa kiểm tra',
      },
      { now: NOW, sessionToken: mod.session!.token },
    );
    expect(locked.identities.alerts[0]?.status).toBe('locked');
    expect(locked.identities.modActions.at(-1)?.type).toBe('lock');
    const login = await applyAccount(
      seed,
      {
        type: 'account.login',
        email: 'kimhuu@example.com',
        password: 'PumoDemo!2026',
        portal: 'user',
      },
      { now: NOW },
    );
    const updated = await applyAccount(
      login.identities,
      { type: 'account.updateProfile', name: 'Tên mới', phone: '0123456789' },
      { now: NOW, sessionToken: login.session!.token },
    );
    expect(updated.account?.name).toBe('Tên mới');
    const invalid = await applyAccount(
      updated.identities,
      {
        type: 'account.updateProfile',
        name: '',
        avatar: 'data:image/svg+xml;base64,AAAA',
      },
      { now: NOW, sessionToken: login.session!.token },
    );
    expect(invalid.error).toBeDefined();
    expect(
      invalid.identities.accounts.find(
        /** Find current account. @param account Account row. @returns Match. */ (
          account,
        ) => account.id === login.account!.id,
      )?.name,
    ).toBe('Tên mới');
    const wrongPassword = await applyAccount(
      updated.identities,
      {
        type: 'account.changePassword',
        currentPassword: 'wrong',
        password: 'NewPassword!2026',
      },
      { now: NOW, sessionToken: login.session!.token },
    );
    expect(wrongPassword.error).toBeDefined();
    expect(
      resolveAccountSession(
        wrongPassword.identities,
        login.session!.token,
        NOW,
      ),
    ).not.toBeNull();
  },
);
it(
  'reuses matching Google accounts and supports recovery for Google-only Users',
  /** Verify Google match/cancel/failure and OTP password creation. @returns Completion. */ async () => {
    const seed = await createIdentitySeed(NOW);
    const cancel = await applyAccount(
      seed,
      {
        type: 'account.google',
        email: 'newgoogle@example.com',
        outcome: 'cancel',
      },
      { now: NOW },
    );
    expect(cancel.identities.accounts).toHaveLength(3);
    expect(cancel.session).toBeUndefined();
    const failure = await applyAccount(
      seed,
      {
        type: 'account.google',
        email: 'newgoogle@example.com',
        outcome: 'fail',
      },
      { now: NOW },
    );
    expect(failure.error).toBeDefined();
    expect(failure.identities.accounts).toHaveLength(3);
    const existing = await applyAccount(
      seed,
      {
        type: 'account.google',
        email: 'KIMHUU@example.com',
        outcome: 'confirm',
      },
      { now: NOW },
    );
    expect(existing.identities.accounts).toHaveLength(3);
    expect(existing.account?.id).toBe('demo-kim-huu');
    const google = await applyAccount(
      seed,
      {
        type: 'account.google',
        email: 'newgoogle@example.com',
        outcome: 'confirm',
      },
      { now: NOW },
    );
    expect(google.account?.password).toBeNull();
    const recovery = await applyAccount(
      google.identities,
      { type: 'account.requestRecovery', email: 'newgoogle@example.com' },
      { now: NOW },
    );
    const reset = await applyAccount(
      recovery.identities,
      {
        type: 'account.resetPassword',
        challengeId: recovery.challengeId!,
        code: '246810',
        password: 'GooglePass!2026',
      },
      { now: NOW },
    );
    expect(
      (
        await applyAccount(
          reset.identities,
          {
            type: 'account.login',
            email: 'newgoogle@example.com',
            password: 'GooglePass!2026',
            portal: 'user',
          },
          { now: NOW },
        )
      ).session,
    ).toBeDefined();
    expect(
      resolveAccountSession(reset.identities, google.session!.token, NOW),
    ).toBeNull();
  },
);
it(
  'accepts a 131072-byte avatar and rejects one byte more',
  /** Verify base64 padding is not counted. @returns Completion. */ async () => {
    const login = await applyAccount(
      await createIdentitySeed(NOW),
      {
        type: 'account.login',
        email: 'kimhuu@example.com',
        password: 'PumoDemo!2026',
        portal: 'user',
      },
      { now: NOW },
    );
    /** Update the avatar with a raw base64 body. @param body Base64 text. @returns Command result. */
    const upload = (body: string) =>
      applyAccount(
        login.identities,
        {
          type: 'account.updateProfile',
          name: 'Hữu',
          avatar: `data:image/png;base64,${body}`,
        },
        { now: NOW, sessionToken: login.session!.token },
      );
    expect((await upload(`${'A'.repeat(174763)}=`)).error).toBeUndefined();
    expect((await upload('A'.repeat(174764))).error).toBeDefined();
  },
);
