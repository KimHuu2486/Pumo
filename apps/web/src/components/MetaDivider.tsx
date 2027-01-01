/** Purpose: Separate adjacent pieces of metadata without a heavy text glyph. */
import type { JSX } from 'react';

/** Render a decorative hairline with a text space for copying and reading.
 * @returns Inline metadata separator.
 */
export function MetaDivider(): JSX.Element {
  return (
    <i className="meta-divider" aria-hidden="true">
      {' '}
    </i>
  );
}
