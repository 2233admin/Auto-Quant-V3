/**
 * Display-only Python highlighting for the code field: keywords, strings, comments and numbers.
 * It reads the text and never changes it. Lines split the way a textarea shows them (CRLF, CR or LF).
 */
export type TokenKind = 'kw' | 'str' | 'com' | 'num'
export type Token = { kind: TokenKind | null; text: string }
/** A triple-quoted string still open at the end of a line. */
export type Carry = '"""' | "'''" | null
export type CodeLine = { text: string; carry: Carry; tokens: Token[] }

const KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '),
)
const WORD_START = /[A-Za-z_À-￿]/
const WORD = /[A-Za-z_À-￿][\wÀ-￿]*/y
const NUMBER = /0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?/y
const STRING_PREFIX = /^(?:[rRbBuUfF]|[rR][bBfF]|[bBfF][rR])$/

/** Index just past the closing quote, or -1 when the line ends first. A backslash skips the next character in every kind of string, raw ones included, as Python's tokenizer does. */
function closeAt(line: string, from: number, quote: string): number {
  for (let i = from; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line.startsWith(quote, i)) return i + quote.length
  }
  return -1
}

export function tokenizeLine(line: string, carry: Carry): { tokens: Token[]; carry: Carry } {
  const tokens: Token[] = []
  const push = (kind: TokenKind | null, text: string) => {
    const last = tokens[tokens.length - 1]
    if (last && last.kind === kind) last.text += text
    else if (text) tokens.push({ kind, text })
  }
  let i = 0
  if (carry) {
    const end = closeAt(line, 0, carry)
    if (end < 0) {
      push('str', line)
      return { tokens, carry }
    }
    push('str', line.slice(0, end))
    i = end
  }
  /** A string whose (optional) prefix starts at `start` and whose quote is at `at`. Returns the carry when it stays open. */
  const string = (start: number, at: number): Carry => {
    const q = line[at]
    const quote = line.startsWith(q + q + q, at) ? q + q + q : q
    const end = closeAt(line, at + quote.length, quote)
    push('str', line.slice(start, end < 0 ? line.length : end))
    i = end < 0 ? line.length : end
    return end < 0 && quote.length === 3 ? (quote as Carry) : null
  }
  while (i < line.length) {
    const c = line[i]
    if (c === '#') {
      push('com', line.slice(i))
      break
    }
    if (c === '"' || c === "'") {
      const open = string(i, i)
      if (open) return { tokens, carry: open }
      continue
    }
    if (WORD_START.test(c)) {
      WORD.lastIndex = i
      const word = WORD.exec(line)![0]
      const next = line[i + word.length]
      if ((next === '"' || next === "'") && STRING_PREFIX.test(word)) {
        const open = string(i, i + word.length)
        if (open) return { tokens, carry: open }
        continue
      }
      push(KEYWORDS.has(word) ? 'kw' : null, word)
      i += word.length
      continue
    }
    if ((c >= '0' && c <= '9') || c === '.') {
      NUMBER.lastIndex = i
      const found = NUMBER.exec(line)?.[0]
      if (found) {
        push('num', found)
        i += found.length
        continue
      }
    }
    push(null, c)
    i++
  }
  return { tokens, carry: null }
}

export function codeLines(source: string): CodeLine[] {
  let carry: Carry = null
  return source.split(/\r\n|\r|\n/).map((text) => {
    const start = carry
    const result = tokenizeLine(text, start)
    carry = result.carry
    return { text, carry: start, tokens: result.tokens }
  })
}
