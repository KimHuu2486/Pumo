/** Purpose: Display and copy one-time bot pairing commands. */
import { useState, type JSX } from 'react';

/** Show the command and its expiry. @param props Bot pairing data. @returns Copy controls. */
export function PairingCommand({ command }: { command: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  /** Copy the current command. @returns Completion. */
  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <>
      <div className="pairing-command">
        <code>{command}</code>
        <button
          type="button"
          className="subtle-button"
          onClick={
            /** Copy pairing command. @returns Nothing. */ () =>
              void handleCopy()
          }
        >
          {copied ? 'Đã sao chép' : 'Sao chép'}
        </button>
      </div>
      <span className="caption">
        Mã có hiệu lực trong 10 phút và chỉ dùng một lần.
      </span>
    </>
  );
}
