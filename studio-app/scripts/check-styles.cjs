#!/usr/bin/env node
// Studio style lint: every colour, spacing step, type size and corner comes from the design tokens
// (src/design/tokens.css, docs/design/studio-design/DESIGN.md). Run: pnpm check:styles
// Optional: node scripts/check-styles.cjs <file.css ...> checks only those files (used by the tests).
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
// The token file: the only place a literal colour or a token value may be written (the paper palette included).
const TOKEN_FILES = new Set(['src/design/tokens.css']);
const SPACING_PROPS = /^(margin|padding|gap|row-gap|column-gap)(-|$)/;
const SPACING_OK = new Set(['0', '0px', '1px', '4px', '8px', '12px', '16px', '24px', '32px']);
const TYPE_PROPS = new Set(['font', 'font-size', 'line-height']);
const TYPE_KEYWORDS = new Set(['inherit', 'initial', 'unset', '100%', 'normal', '1']);
const RADIUS_OK = new Set(['0', '0px', '50%', 'var(--radius-control)', 'var(--radius-float)', 'inherit']);
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.css') ? [p] : [];
  });
}

function stripComments(text) {
  // Keep newlines so line numbers survive.
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function declarations(text) {
  const out = [];
  const re = /(^|[{;])(\s*)(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const at = m.index + m[1].length + m[2].length;
    const line = text.slice(0, at).split('\n').length;
    out.push({ prop: m[3], value: m[4].trim().replace(/\s*!important$/, ''), line });
  }
  return out;
}

function tokenNames() {
  const text = stripComments(fs.readFileSync(path.join(SRC, 'design', 'tokens.css'), 'utf8'));
  return new Set(declarations(text).filter((d) => d.prop.startsWith('--')).map((d) => d.prop));
}

function check(file, tokens) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const isToken = TOKEN_FILES.has(rel);
  const problems = [];
  const report = (d, msg) => problems.push(`${rel}:${d.line}  ${d.prop}: ${d.value}\n    ${msg}`);
  for (const d of declarations(stripComments(fs.readFileSync(file, 'utf8')))) {
    if (d.prop.startsWith('--')) {
      if (isToken) continue;
      if (tokens.has(d.prop)) {
        report(d, `redefines the design token ${d.prop}; change it in src/design/tokens.css or not at all.`);
      } else if (COLOUR.test(d.value)) {
        report(d, 'a colour is defined outside the token file; add it to src/design/tokens.css (both themes) and reference it here.');
      }
      continue;
    }
    if (COLOUR.test(d.value)) {
      report(d, 'literal colour; use a colour token such as var(--line) or var(--text), or add one to src/design/tokens.css.');
    }
    if (SPACING_PROPS.test(d.prop)) {
      const off = (d.value.match(/(?<![\w.-])-?\d*\.?\d+px\b/g) || []).filter((v) => !SPACING_OK.has(v.replace(/^-/, '')));
      if (off.length) report(d, `off-scale spacing ${off.join(', ')}; use var(--space-1|2|3|4|6|8) (4/8/12/16/24/32px).`);
    }
    if (TYPE_PROPS.has(d.prop) && !TYPE_KEYWORDS.has(d.value) && (!d.value.includes('var(') || /(?<![\w.-])\d*\.?\d+(px|pt|em|rem)(?![\w-])/.test(d.value))) {
      report(d, 'literal type size; use a type token: font: var(--type-body) (or --type-label, --type-small, ...), font-size: var(--size-body).');
    }
    if (/radius$/.test(d.prop) && !d.value.split(/\s+/).every((v) => RADIUS_OK.has(v))) {
      report(d, 'corners are square (DESIGN.md, direction H): use 0 or var(--radius-control) / var(--radius-float); 50% only for round dots.');
    }
  }
  return problems;
}

function main() {
  const tokens = tokenNames();
  const args = process.argv.slice(2);
  const files = args.length ? args.map((a) => path.resolve(a)) : walk(SRC);
  const problems = files.flatMap((f) => check(f, tokens));
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`\n${problems.length} style problem(s) in ${new Set(problems.map((p) => p.split(':')[0])).size} file(s). Tokens: src/design/tokens.css; rules: docs/design/studio-design/DESIGN.md.`);
    process.exit(1);
  }
  console.log(`styles ok: ${files.length} CSS files use design tokens`);
}

if (require.main === module) main();
module.exports = { check, declarations, stripComments, tokenNames };
