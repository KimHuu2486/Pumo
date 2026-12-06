/** Purpose: Verify deterministic prompt rewriting when a user clicks a Pumi clarify candidate chip. */
import { describe, expect, it } from 'vitest';
import { rewritePromptWithChoice } from './pumi-prompt';

describe('rewritePromptWithChoice', /** Groups clarify candidate prompt rewrite unit tests. @returns No value. */ () => {
  it('replaces the shared candidate token with the chosen full name', /** Verifies exact case replacement. @returns No value. */ () => {
    expect(
      rewritePromptWithChoice(
        'Tổng chi ví VCB tháng này',
        ['VCB Lương', 'VCB Phụ'],
        'VCB Lương',
      ),
    ).toBe('Tổng chi ví VCB Lương tháng này');
  });

  it('matches the token case-insensitively on word boundaries', /** Verifies case-insensitive word-boundary matching. @returns No value. */ () => {
    expect(
      rewritePromptWithChoice(
        'tổng chi ví vcb tháng này',
        ['VCB Lương', 'VCB Phụ'],
        'VCB Phụ',
      ),
    ).toBe('tổng chi ví VCB Phụ tháng này');
  });

  it('appends the chosen name when no shared token is present', /** Verifies fallback append behavior. @returns No value. */ () => {
    expect(
      rewritePromptWithChoice(
        'Còn bao nhiêu?',
        ['Ăn uống', 'Đi lại'],
        'Đi lại',
      ),
    ).toBe('Còn bao nhiêu? Đi lại');
  });
});
