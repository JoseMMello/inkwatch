// Best-effort secret filter (same rules as hook.mjs). The hook is copied alone to
// ~/.inkwatch/ and cannot import anything, so the rules are duplicated there; the test
// test/unit.mjs checks that both copies stay identical.
// ---- start of rules (keep identical to hook.mjs) ----
const SECRET_RULES = [
  // Auth headers: Authorization: Bearer xxx / Basic xxx
  [/((?:proxy-)?authorization|x-api-key|api-key|cookie|set-cookie)(\s*[:=]\s*)("[^"]*"|'[^']*'|(?:bearer|basic|token)\s+[^\s"';&|]+|[^\s"';&|]+)/gi, '$1$2[redacted]'],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]'],
  // key=value and key: value with suspicious names (PASSWORD=..., --token xyz, api_key: ...)
  [/((?:^|[\s"'&?;,{(])[\w.-]*(?:passw(?:or)?d|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w.-]*["']?)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"'&;,)}]+)/gi, '$1$2[redacted]'],
  // --password xyz, -p:  --token xyz
  [/((?:^|\s)--?[\w-]*(?:passw(?:or)?d|secret|token|api[_-]?key|access[_-]?key)[\w-]*)(\s+)("[^"]*"|'[^']*'|[^\s"';&|-][^\s"';&|]*)/gi, '$1$2[redacted]'],
  // user:password inside a URL
  [/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+):([^\s/@]+)@/gi, '$1$2:[redacted]@'],
  // Known token prefixes
  [/\b(sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|npm_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[redacted]'],
  // Long hex (32+) and long base64 (40+)
  [/\b[0-9a-fA-F]{32,}\b/g, '[hex redacted]'],
  // long base64: only if some piece (between slashes) has 40+ chars with upper, lower and a digit.
  // So paths like /home/ana/project-2024/src/... are not mistaken for secrets.
  [/(?<![\w.-])[A-Za-z0-9+/_-]{40,}={0,2}(?![\w.-])/g, (m) => (m.split('/').some((p) => p.length >= 40 && /[0-9]/.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p)) ? '[base64 redacted]' : m)],
];
// ---- end of rules ----
export function redact(s) {
  if (typeof s !== 'string' || !s) return s;
  for (const [re, rep] of SECRET_RULES) s = s.replace(re, rep);
  return s;
}
