/** Purpose: Render original icon assets and unavailable demo controls. Input: control props. Output: accessible controls. */
import { useId } from 'react';
import type { JSX, ReactNode } from 'react';
interface IconProps {
  name: string;
  className?: string;
}
/** Render an original exported Figma icon. @param props Icon name and style. @returns Decorative image. */
export function Icon({ name, className = '' }: IconProps): JSX.Element {
  return (
    <img
      className={`icon ${className}`}
      data-icon={name}
      src={new URL(`../assets/icons/${name}.svg`, import.meta.url).href}
      alt=""
      aria-hidden="true"
    />
  );
}
interface UnavailableProps {
  children: ReactNode;
  className?: string;
  label?: string;
}
/** Expose an unavailable control and its reason to keyboard users. @param props Display content. @returns Focusable disabled control. */
export function Unavailable({
  children,
  className = '',
  label,
}: UnavailableProps): JSX.Element {
  const tooltipId = useId();
  return (
    <span
      className={`unavailable ${className}`}
      tabIndex={0}
      role="button"
      aria-disabled="true"
      aria-label={label}
      aria-describedby={tooltipId}
    >
      {children}
      <span id={tooltipId} className="unavailable-reason" role="tooltip">
        Chưa khả dụng
      </span>
    </span>
  );
}
