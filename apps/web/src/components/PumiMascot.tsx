/** Shared Pumi animation for the welcome screen and empty conversations. */

/** Render the mascot with a static fallback for reduced motion.
 * @param props Layout class and optional accessible description.
 * @returns Layered illustration with a shared animation timeline.
 */
export function PumiMascot(props: { className: string; label?: string }) {
  return (
    <span
      className={props.className}
      role={props.label ? 'img' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
    >
      <span className="pumi-art">
        <span className="pumi-shadow" />
        <span className="pumi-flight" />
        <span className="pumi-star" />
      </span>
    </span>
  );
}
