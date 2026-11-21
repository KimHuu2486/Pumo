/** Purpose: Connect field labels and errors. Input: field props. Output: accessible field wrapper. */
import type { JSX, ReactNode } from 'react';
interface FieldProps {
  label: string;
  id: string;
  error?: string;
  children: ReactNode;
  className?: string;
}
/** Render a consistently labelled field with associated error text. @param props Field label, content and error. @returns Field wrapper. */
export function Field({
  label,
  id,
  error,
  children,
  className = '',
}: FieldProps): JSX.Element {
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
