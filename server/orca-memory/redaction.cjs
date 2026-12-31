'use strict';
// Orca 1.4.214 src/shared/crash-reporting/crash-report-redaction.ts (MIT, Copyright (c) 2026 Lovecast Inc.). See LICENSE.
// Types removed, imports adapted for the bundled CommonJS runtime.
const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[baprse]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
]
const CREDENTIAL_URL_PATTERN = /\b[A-Za-z0-9._%+-]+:[A-Za-z0-9._%+-]+@(?=[^/\s]+)/g
// An env-style prefix such as NOTION_ in NOTION_TOKEN, where \b alone never matches the key word.
const SECRET_KEY = String.raw`(?:[A-Za-z0-9_]+_)?(?:token|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret|secret|password|account[_-]?key|access[_-]?key|private[_-]?key)`
const SECRET_KEY_END = String.raw`(?:\\?["'])?\s*[:=]`
// An escaped quote never carries a value past the next assignment, which keeps its own redaction.
const BEFORE_NEXT_SECRET = String.raw`(?![\s,;&{]{0,8}\\?["']?\b${SECRET_KEY}${SECRET_KEY_END})`
const SECRET_ASSIGNMENT_PATTERN = new RegExp(
  String.raw`\b(${SECRET_KEY})${SECRET_KEY_END}\s*(?:\\"(?:${BEFORE_NEXT_SECRET}(?:\\[^"]|[^"\\\r\n]))*\\"|"(?:${BEFORE_NEXT_SECRET}(?:\\.|[^"\\\r\n]))*"|"[^"\r\n]*"|'[^'\r\n]*'|[^&\s,;]+)`,
  'gi'
)

function redactSecretLike(value        )         {
  let redacted = value.replace(CREDENTIAL_URL_PATTERN, '[redacted-credential]@')
  redacted = redacted.replace(
    SECRET_ASSIGNMENT_PATTERN,
    (_match, key        ) => `${key}=[redacted]`
  )
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, '[redacted-secret]')
  }
  return redacted
}


module.exports={redactSecretLike};
