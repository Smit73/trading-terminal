/**
 * Allowlisted MIME types for EIP-6963 wallet icons rendered exclusively inside `<img>` tags.
 *
 * Security invariant: `<img>` elements cannot execute JavaScript embedded inside SVG data URIs
 * in modern browsers, whereas inline `<svg>`, `<object>`, or `dangerouslySetInnerHTML` can.
 * Restricting strictly to `data:image/` also blocks remote network requests (`http:`/`https:`),
 * aligning with our locked `img-src 'self' data:` CSP.
 */
const ALLOWED_DATA_IMAGE_PREFIXES = [
  "data:image/png",
  "data:image/jpeg",
  "data:image/jpg",
  "data:image/webp",
  "data:image/gif",
  "data:image/svg+xml",
] as const;

/** Maximum permitted icon data URI length (`128 KB`) to prevent memory/DoS abuse. */
const MAX_ICON_DATA_URI_LENGTH = 131_072;

/** Strict structural pattern for safe `data:image/...` URIs. */
const SAFE_DATA_IMAGE_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;charset=[a-zA-Z0-9-]+)?(?:;base64)?,[A-Za-z0-9+/=%._~!$&'()*+,;:@\-\s]+$/i;

/**
 * Validates an EIP-6963 wallet provider icon string against an allowlisted `data:image/` prefix.
 *
 * Returns the trimmed URI when safe to pass to `<img src={...} />`, or `null` when missing,
 * remote (`http:`/`https:`), executable (`javascript:`, `data:text/html`), or malformed.
 */
export function validateWalletIconDataUri(rawIcon: string | undefined): string | null {
  if (!rawIcon) {
    return null;
  }

  const trimmed = rawIcon.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ICON_DATA_URI_LENGTH) {
    return null;
  }

  // Reject control characters (newlines/NUL/etc.) that could break parsers.
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }

  const lower = trimmed.toLowerCase();
  const hasAllowedPrefix = ALLOWED_DATA_IMAGE_PREFIXES.some(
    (prefix) => lower.startsWith(`${prefix};`) || lower.startsWith(`${prefix},`),
  );
  if (!hasAllowedPrefix) {
    return null;
  }

  if (!SAFE_DATA_IMAGE_PATTERN.test(trimmed)) {
    return null;
  }

  const commaIndex = trimmed.indexOf(",");
  if (commaIndex === -1 || commaIndex === trimmed.length - 1) {
    return null;
  }

  return trimmed;
}
