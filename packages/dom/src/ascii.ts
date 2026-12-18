/** https://infra.spec.whatwg.org/#ascii-whitespace */
export function isAsciiWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d;
}

export function hasAsciiWhitespace(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (isAsciiWhitespace(s.charCodeAt(i))) return true;
  return false;
}

/** https://infra.spec.whatwg.org/#strip-leading-and-trailing-ascii-whitespace */
export function trimAscii(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && isAsciiWhitespace(s.charCodeAt(start))) start++;
  while (end > start && isAsciiWhitespace(s.charCodeAt(end - 1))) end--;
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

/** Compare against an ASCII-lowercased string without allocating a folded copy. */
export function equalsAsciiLowercase(value: string, lower: string): boolean {
  if (value === lower) return true;
  if (value.length !== lower.length) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if ((c >= 0x41 && c <= 0x5a ? c + 0x20 : c) !== lower.charCodeAt(i)) return false;
  }
  return true;
}
