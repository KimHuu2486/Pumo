/** Purpose: Gate sandbox-only demo tools (fixture reset, simulated failures) behind one URL flag check. */

/** Decide whether demo tools may be shown.
 * @param isApiMode True when the app talks to a real backend, where the tools must never appear.
 * @param queries Page and hash query strings that may carry `demoTools=1`.
 * @returns True only in the sandbox when at least one query carries the flag.
 */
export function resolveDemoTools(
  isApiMode: boolean,
  queries: readonly (string | URLSearchParams)[],
): boolean {
  return (
    !isApiMode &&
    queries.some(
      /** Check one query source. @param query Raw or parsed query. @returns True when the flag is set. */ (
        query,
      ) => new URLSearchParams(query).get('demoTools') === '1',
    )
  );
}
