/** Purpose: Copy the exact identifier or sample shown in the inspector. */
import { useState } from 'react';
/** Report clipboard success and failures without blocking navigation. @returns Clipboard action. */
export function CopyButton({ value }: { value: string }) {
  const [status, setStatus] = useState('Chép');
  /** Copy on explicit activation. @returns Completion. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Đã chép');
    } catch {
      setStatus('Không chép được');
    }
  }
  return (
    <button className="lab-link" onClick={copy} aria-live="polite">
      {status}
    </button>
  );
}
