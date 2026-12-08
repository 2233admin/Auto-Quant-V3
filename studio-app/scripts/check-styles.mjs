import { readdirSync, readFileSync } from 'node:fs'
import { generate, parse, walk } from 'css-tree'
import ts from 'typescript'

const tokens = 'src/design/tokens.css'
const ui = 'src/components/ui/'
const controlClass = /^ui-(?:button|icon-button|select|date-input|segmented|segment|chip|option)(?:--|$)/
const obsoleteToken = 'Replace the retired --pa- variable with a Studio token from design/tokens.css.'

// Only the final compound selector is sized: `.ui-button > svg` sizes the
// icon, and `.card:has(button)` sizes the card. :is() and :where(), on the
// other hand, can match the control itself.
function targets(selector, matches, inherited = false) {
  let match = false
  for (const part of selector.children) {
    if (part.type === 'Combinator' || part.type === 'PseudoElementSelector') match = false
    else if (part.type === 'NestingSelector') match ||= inherited
    else if (part.type === 'PseudoClassSelector' && /^(is|where)$/i.test(part.name)) {
      match ||= part.children?.first?.children?.some(s => targets(s, matches, inherited)) ?? false
    } else match ||= matches(part)
  }
  return match
}

const isUiClass = part => part.type === 'ClassSelector' && part.name.startsWith('ui-')
const isControl = part => (part.type === 'TypeSelector' && part.name.toLowerCase() === 'button') ||
  (part.type === 'ClassSelector' && controlClass.test(part.name))

function token(node, prefix) {
  return node.type === 'Function' && node.name.toLowerCase() === 'var' && node.children.size === 1 &&
    node.children.first.type === 'Identifier' && node.children.first.name.startsWith(prefix) && node.children.first.name.length > prefix.length
}

function radiusPart(node) {
  return token(node, '--radius-') || (node.type === 'Number' && node.value === '0') ||
    (node.type === 'Percentage' && node.value === '50') || (node.type === 'Operator' && node.value === '/')
}

function literalColor(node) {
  return (node.type === 'Hash' && /^(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(node.value)) ||
    (node.type === 'Function' && /^(?:rgba?|oklch)$/i.test(node.name))
}

// An OR branch that doesn't require reduced motion (or a negated feature)
// must not give the entire block permission to use !important.
function requiresReduce(node) {
  if (node?.type === 'Feature') return node.name.toLowerCase() === 'prefers-reduced-motion' && node.value?.name?.toLowerCase() === 'reduce'
  if (node?.type !== 'Condition') return false
  const terms = node.children.toArray()
  if (terms.some(n => n.type === 'Identifier' && n.name.toLowerCase() === 'not')) return false
  const parts = terms.filter(n => n.type !== 'Identifier')
  return terms.some(n => n.type === 'Identifier' && n.name.toLowerCase() === 'or')
    ? parts.length > 0 && parts.every(requiresReduce) : parts.some(requiresReduce)
}

function reducedMotionMedia(node) {
  const list = node.prelude?.children?.first
  return node.name.toLowerCase() === 'media' && list?.type === 'MediaQueryList' &&
    list.children.toArray().every(q => q.modifier !== 'not' && requiresReduce(q.condition))
}

function checkCss(file, source, report) {
  const tree = parse(source, { positions: true, parseCustomProperty: true, filename: file,
    onParseError(error, fallback) {
      if (fallback?.type === 'Raw') report(error.line, `Fix the CSS syntax so the style guard can read it: ${error.message}.`)
    },
  })
  const sizes = [] // active CSS rules, including explicit nesting with &
  const reduced = new Set()
  const at = (node, message) => report(node.loc.start.line, message)
  walk(tree, {
    enter(node) {
      if (node.type === 'Rule') {
        const selectors = node.prelude.children
        const outer = sizes.at(-1)
        sizes.push({
          ui: selectors?.some(s => targets(s, isUiClass, outer?.ui)),
          control: selectors?.some(s => targets(s, isControl, outer?.control)),
        })
        selectors?.forEach(s => {
          const first = s.children.first
          if (first.type === 'IdSelector' && first.name === 'root') at(first, 'Remove the #root selector prefix; style the owning component instead.')
        })
      }
      if (node.type === 'Atrule' && file === 'src/motion/motion.css' && reducedMotionMedia(node)) reduced.add(node)
      if (node.type === 'Feature' && node.kind === 'media' && node.name.toLowerCase() === 'max-width' &&
          node.value?.type === 'Dimension' && node.value.unit.toLowerCase() === 'px' && Number(node.value.value) < 1024) {
        at(node, 'Remove the mobile max-width rule or use a Studio desktop breakpoint of at least 1024px.')
      }
      if (file !== tokens && literalColor(node)) at(node, `Move ${generate(node)} to design/tokens.css and reference the color with var().`)
      if (node.type === 'Identifier' && node.name.startsWith('--pa-')) at(node, obsoleteToken)
      if (node.type !== 'Declaration') return
      if (node.property.startsWith('--pa-')) at(node, obsoleteToken)
      if (node.important && file !== 'src/print.css' && !reduced.size) at(node, 'Remove !important; fix the declaration in the owning stylesheet.')
      const prop = node.property.toLowerCase()
      const parts = node.value.children
      if (file !== tokens && prop === 'border-radius' && (!parts || parts.isEmpty || !parts.toArray().every(radiusPart))) {
        at(node, 'border-radius: 用 tokens.css 里的 --radius-card/tile/option/icon/pill (or 0 / 50%).')
      }
      if (prop !== 'height' && prop !== 'min-height') return
      const target = sizes.at(-1)
      if (target?.ui && file !== `${ui}ui.css`) at(node, `Remove this ${prop} override; set UI control size in components/ui/ui.css.`)
      else if (target?.control && (parts?.size !== 1 || !token(parts.first, '--control-'))) {
        at(node, `Use var(--control-*) for control ${prop}.`)
      }
    },
    leave(node) {
      if (node.type === 'Rule') sizes.pop()
      if (node.type === 'Atrule') reduced.delete(node)
    },
  })
}

// Inspect statically written class/type values, including conditional and
// template branches. Don't treat arbitrary JSX text or a comment as markup.
function* literals(expr) {
  if (!expr) return
  if (ts.isStringLiteralLike(expr)) yield expr
  else if (ts.isTemplateExpression(expr)) {
    yield expr.head
    for (const span of expr.templateSpans) { yield* literals(span.expression); yield span.literal }
  } else if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) yield* literals(expr.expression)
  else if (ts.isConditionalExpression(expr)) { yield* literals(expr.whenTrue); yield* literals(expr.whenFalse) }
  else if (ts.isBinaryExpression(expr)) {
    if ([ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(expr.operatorToken.kind)) yield* literals(expr.left)
    if ([ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(expr.operatorToken.kind)) yield* literals(expr.right)
  }
}

function checkScript(file, source, report) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false)
  const at = (node, message) => report(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, message)
  function visit(node) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && node.text.includes('--pa-')) at(node, obsoleteToken)
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf)
      if (tag === 'select' && file !== `${ui}Select.tsx`) at(node.tagName, 'Replace the native <select> with <Select> from components/ui.')
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr) || !attr.initializer) continue
        const name = attr.name.getText(sf)
        if (name !== 'className' && name !== 'type') continue
        const value = ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer
        for (const text of literals(value)) {
          if (name === 'className' && file !== `${ui}PageHeader.tsx` && /(?:^|\s)(?:pg-head|library-title|wb-title-card|rp-lhead)(?:\s|$)/.test(text.text)) at(text, 'Use <PageHeader> from components/ui instead of a legacy page header.')
          if (name === 'className' && /(?:^|\s)(?:mk|mkw)(?:\s|$)/.test(text.text)) at(text, 'Remove the retired Direction H micro-label class; keep meaningful content.')
          if (file.startsWith(ui)) continue
          if (name === 'type' && /^checkbox$/i.test(text.text)) at(text, 'Use <Checkbox> from components/ui instead of a native checkbox.')
          if (name === 'className' && /(?:^|\s)(?:abtn[\w-]*|btn(?:--[\w-]+)?)(?:\s|$)/.test(text.text)) at(text, 'Replace the legacy button class with <Button> or <IconButton> from components/ui.')
          if (name === 'type' && /^(?:date|datetime-local)$/i.test(text.text)) at(text, 'Use <DateField> or <DateTimeField> from components/ui instead of a native date input.')
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = `${directory}/${entry.name}`
    if (entry.isDirectory()) { scan(file); continue }
    if (!entry.isFile() || !/\.(css|tsx?)$/.test(file)) continue
    const source = readFileSync(file, 'utf8')
    const report = (line, message) => { console.error(`${file}:${line}: ${message}`); process.exitCode = 1 }
    if (file.endsWith('.css')) checkCss(file, source, report)
    else if (file.endsWith('.tsx') || source.includes('--pa-')) checkScript(file, source, report)
  }
}

scan('src')
