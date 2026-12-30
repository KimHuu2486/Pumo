/** Purpose: Verify deterministic prompt rewriting when a user clicks a Pumi clarify candidate chip. */
import { describe, expect, it } from 'vitest';
import { rewritePromptWithChoice } from './pumi-prompt';

describe(
  'rewritePromptWithChoice',
  /** Groups clarify candidate prompt rewrite unit tests. @returns No value. */ () => {
    it(
      'replaces the shared candidate token with the chosen full name',
      /** Verifies exact case replacement. @returns No value. */ () => {
        expect(
          rewritePromptWithChoice(
            'Tổng chi ví VCB tháng này',
            ['VCB Lương', 'VCB Phụ'],
            'VCB Lương',
          ),
        ).toBe('Tổng chi ví VCB Lương tháng này');
      },
    );

    it(
      'matches the token case-insensitively on word boundaries',
      /** Verifies case-insensitive word-boundary matching. @returns No value. */ () => {
        expect(
          rewritePromptWithChoice(
            'tổng chi ví vcb tháng này',
            ['VCB Lương', 'VCB Phụ'],
            'VCB Phụ',
          ),
        ).toBe('tổng chi ví VCB Phụ tháng này');
      },
    );

    it(
      'appends the chosen name when no shared token is present',
      /** Verifies fallback append behavior. @returns No value. */ () => {
        expect(
          rewritePromptWithChoice(
            'Còn bao nhiêu?',
            ['Ăn uống', 'Đi lại'],
            'Đi lại',
          ),
        ).toBe('Còn bao nhiêu? Đi lại');
      },
    );
  },
);

it.each([
  [
    'Ví Không Tồn Tại QA 987654 còn bao nhiêu?',
    'Ví Pumi QA 2712 còn bao nhiêu?',
  ],
  ['Tổng chi ví ABC tháng này', 'Tổng chi ví Pumi QA 2712 tháng này'],
  ['Số dư ví nguồn ABC?', 'Số dư ví nguồn Pumi QA 2712?'],
  ['Ví Pumi QA 2712 còn bao nhiêu?', 'Ví Pumi QA 2712 còn bao nhiêu?'],
])(
  'replaces a missing wallet without appending two names: %s',
  /** Checks wallet selection with unrelated candidates. @param prompt Original question. @param expected Corrected question. @returns Nothing. */ (
    prompt,
    expected,
  ) => {
    expect(
      rewritePromptWithChoice(
        prompt,
        ['MBbank', 'Tiền mặt', 'Pumi QA 2712'],
        'Pumi QA 2712',
        true,
      ),
    ).toBe(expected);
  },
);

it(
  'keeps wallet text when choosing a purpose',
  /** Checks separation of chip groups. @returns Nothing. */ () => {
    expect(
      rewritePromptWithChoice(
        'Ví QA còn bao nhiêu?',
        ['Ăn uống', 'Đi lại'],
        'Đi lại',
        false,
      ),
    ).toBe('Ví QA còn bao nhiêu? Đi lại');
  },
);
