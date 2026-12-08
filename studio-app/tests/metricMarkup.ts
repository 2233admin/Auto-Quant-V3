/** Read the term and its published value, excluding the optional definition button and its help. */
export function metricValues(html: string): [string, string][] {
  return [...html.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/g)]
    .map(([, term, value]) => [term.match(/<span\b[^>]*>([^<>]*)<\/span>\s*$/)?.[1].trim() ?? term.replace(/<[^>]+>/g, '').trim(), value.replace(/<[^>]+>/g, '').trim()])
}
