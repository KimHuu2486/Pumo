/** Purpose: Lay out Pumi replies as readable text without interpreting HTML or links. */
import type { JSX, ReactNode } from 'react';

/** Emphasize VND amounts while keeping the original text and signs intact.
 * @param line Plain assistant text.
 * @returns Text with inline currency spans.
 */
function highlightMoney(line: string): ReactNode {
  return line.split(/([+−-]?\d{1,19}(?:\.\d{3}){0,6}[ \u00a0]?₫)/u).map(
    /** Odd entries are captured amounts. @param part Text or amount. @param index Token position. @returns Inline content. */
    (part, index) =>
      index % 2 ? (
        <strong className="pumi-reply-amount" key={index}>
          {part}
        </strong>
      ) : (
        part
      ),
  );
}

/** Render consecutive bullet lines as a list and separate paragraphs at blank lines.
 * @param props Validated plain text from the assistant.
 * @returns Accessible reply blocks.
 */
export function PumiReply({ text }: { text: string }): JSX.Element {
  const blocks: JSX.Element[] = [];
  const lines = text.trim().split(/\r?\n/);
  const bullet = /^[-•] +/u;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!.trim();
    if (!line) {
      i++;
      continue;
    }
    if (bullet.test(line)) {
      const items: JSX.Element[] = [];
      while (i < lines.length && bullet.test(lines[i]!.trim())) {
        items.push(
          <li key={i}>
            {highlightMoney(lines[i]!.trim().replace(bullet, ''))}
          </li>,
        );
        i++;
      }
      blocks.push(<ul key={i - 1}>{items}</ul>);
    } else {
      blocks.push(<p key={i}>{highlightMoney(line)}</p>);
      i++;
    }
  }
  return <div className="pumi-reply">{blocks}</div>;
}
