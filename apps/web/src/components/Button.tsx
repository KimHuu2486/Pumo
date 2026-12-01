/** Purpose: Render inline currentColor SVG icons and unavailable demo controls. Input: control props. Output: accessible controls. */
import { useId } from 'react';
import type { JSX, ReactNode } from 'react';
import { SvgIcon } from './icons';
interface IconProps {
  name: string;
  className?: string;
}
/** Render an inline currentColor SVG icon preserving the existing Icon signature. @param props Icon name and style. @returns Decorative SVG icon. */
export function Icon({ name, className = '' }: IconProps): JSX.Element {
  return <SvgIcon name={name} className={className} />;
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
