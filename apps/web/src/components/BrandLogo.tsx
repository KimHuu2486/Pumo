/** Purpose: Render the Pumo brand mark with theme-aware wordmark contrast in both Light and Dark modes. */
import { useId } from 'react';
import type { JSX } from 'react';

interface BrandLogoProps {
  className?: string;
  width?: number;
  height?: number;
}

/** Renders the inline Pumo logo preserving the gradient mark while adapting wordmark ink via CSS color.
 * @param props Optional sizing and CSS class overrides.
 * @returns Accessible brand mark SVG.
 */
export function BrandLogo({
  className = 'brand-logo',
  width = 140,
  height = 44,
}: BrandLogoProps): JSX.Element {
  const gradientPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox="0 0 184 62"
      fill="none"
      role="img"
      aria-label="Pumo"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M2.19995 34.7008V24.5008C2.19995 12.8008 13.1 6.20078 25.7 6.10078L30.7 5.80078V15.8008C30.7 21.3008 27.2999 23.0008 21.1 23.0008H17.2C13.8 23.0008 12.4 24.4008 11.4 27.5008C7.59995 28.3008 4.09995 31.1008 2.19995 34.7008Z"
        fill={`url(#${gradientPrefix}-p0)`}
      />
      <path
        d="M30.7 5.79879C42.8 4.49879 51.7 12.4988 52 23.1988C48.4 25.9988 43.0999 28.0988 37.5999 27.9988C33.2999 27.9988 31.2 26.1988 31 21.8988L30.7 5.79879Z"
        fill={`url(#${gradientPrefix}-p1)`}
      />
      <path
        d="M2.19996 45.3984C1.89996 37.3984 8.19996 31.9984 17.9 30.1984C22.8 29.3984 27.3 29.2984 31.7 29.0984C34.3 25.0984 37.1 23.8984 42.2 23.2984C46.7 22.6984 49.4 21.1984 51.5 18.8984C53.1 26.5984 50.7 34.5984 45.2 38.5984C40.8 41.7984 35.7 42.7984 28.2 42.7984H19.3C12 42.7984 5.99996 43.5984 2.19996 45.3984Z"
        fill={`url(#${gradientPrefix}-p2)`}
      />
      <path
        d="M31.7 29.0984C35.9 23.7984 40.5 24.4984 45.7 22.4984C48.4 21.6984 50.1 20.1984 51.5 18.8984C53.1 27.3984 50.2 34.9984 45.2 38.5984C41.2 41.3984 36.2 42.5984 28.2 42.7984C33.4 39.6984 34.1 34.7984 31.7 29.0984Z"
        fill={`url(#${gradientPrefix}-p3)`}
      />
      <path
        d="M2.20002 45.4008C6.20002 43.6008 12 42.8008 20.8 42.8008C17.7 44.0008 17.5 47.0008 17.5 50.7008V56.4008C17.5 59.6008 3.10002 58.4008 2.00002 52.3008C1.80002 50.2008 1.80002 47.9008 2.20002 45.4008Z"
        fill={`url(#${gradientPrefix}-p4)`}
      />
      <path
        d="M66.5 40.5016V31.0016M66.5 31.0016V17.1016H77.6C89.4 17.1016 89.4 31.0016 77.6 31.0016H66.5Z"
        strokeWidth="5.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M94 17.1016V30.7016C94 45.8016 114 45.8016 114 30.7016V17.1016"
        strokeWidth="5.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M123.3 40.5016V17.1016L136 34.8016L148.7 17.1016V40.5016"
        strokeWidth="5.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M178.7 28.8016C178.7 35.2633 173.507 40.5016 167.1 40.5016C160.694 40.5016 155.5 35.2633 155.5 28.8016C155.5 22.3398 160.694 17.1016 167.1 17.1016C173.507 17.1016 178.7 22.3398 178.7 28.8016Z"
        strokeWidth="5.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <defs>
        <linearGradient
          id={`${gradientPrefix}-p0`}
          x1="2.19995"
          y1="34.7008"
          x2="31.0971"
          y2="6.20355"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#008E65" />
          <stop offset="0.55" stopColor="#009C53" />
          <stop offset="1" stopColor="#46AD09" />
        </linearGradient>
        <linearGradient
          id={`${gradientPrefix}-p1`}
          x1="30.7"
          y1="5.66016"
          x2="52.7852"
          y2="22.5043"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#96D900" />
          <stop offset="0.65" stopColor="#80D300" />
          <stop offset="1" stopColor="#3AB900" />
        </linearGradient>
        <linearGradient
          id={`${gradientPrefix}-p2`}
          x1="2.1897"
          y1="18.8984"
          x2="39.1005"
          y2="46.643"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#2E9C21" />
          <stop offset="0.4" stopColor="#388F16" />
          <stop offset="1" stopColor="#009B48" />
        </linearGradient>
        <linearGradient
          id={`${gradientPrefix}-p3`}
          x1="28.2"
          y1="42.7984"
          x2="52.0994"
          y2="19.0578"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#008D56" />
          <stop offset="0.6" stopColor="#00A14D" />
          <stop offset="1" stopColor="#4ABD00" />
        </linearGradient>
        <linearGradient
          id={`${gradientPrefix}-p4`}
          x1="1.86865"
          y1="42.8008"
          x2="16.8543"
          y2="61.3164"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#00A053" />
          <stop offset="0.55" stopColor="#1BC867" />
          <stop offset="1" stopColor="#40CE70" />
        </linearGradient>
      </defs>
    </svg>
  );
}
