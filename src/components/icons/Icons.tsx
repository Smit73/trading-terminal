import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

/** Pure static JSX ChevronDown icon (zero third-party icon dependencies). */
export function ChevronDownIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" {...props}>
      <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Pure static JSX Search icon. */
export function SearchIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" {...props}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" strokeLinecap="round" />
    </svg>
  );
}

/** Pure static JSX Close (X) icon. */
export function CloseIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" {...props}>
      <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
    </svg>
  );
}

/** Pure static JSX Zap icon representing 1-click ephemeral session speed. */
export function ZapIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" {...props}>
      <path d="M9 1.75L3.5 9h4.25L7 14.25 12.5 7H8.25L9 1.75z" strokeLinejoin="round" />
    </svg>
  );
}

/** Pure static JSX Wallet icon fallback when EIP-6963 provider lacks a valid data:image icon. */
export function WalletIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" {...props}>
      <rect x="2" y="3.5" width="12" height="9.5" rx="2" />
      <path d="M10.5 8.25h3.5" strokeLinecap="round" />
      <circle cx="11" cy="8.25" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Pure static JSX ShieldCheck icon for security/verification badges. */
export function ShieldCheckIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" {...props}>
      <path d="M8 1.75L3 4v4c0 3.25 2.15 5.6 5 6.25 2.85-.65 5-3 5-6.25V4L8 1.75z" />
      <path d="M5.75 8.25l1.5 1.5 3-3.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Pure static JSX AlertTriangle icon for slippage and unprotected-position warnings. */
export function AlertTriangleIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" {...props}>
      <path d="M8 2.25L1.75 13.25h12.5L8 2.25z" strokeLinejoin="round" />
      <path d="M8 6.25v3.25" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Pure static JSX Lock icon indicating isolated-only asset constraints. */
export function LockIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" {...props}>
      <rect x="3.25" y="7" width="9.5" height="6.75" rx="1.5" />
      <path d="M5.25 7V5.25a2.75 2.75 0 015.5 0V7" />
    </svg>
  );
}

/** Pure static JSX OrderBook toggle icon. */
export function ColumnsIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M8 2.5v11" />
    </svg>
  );
}
