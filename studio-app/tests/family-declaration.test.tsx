import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionHttpError } from '../src/actions/client'
import { FamilyDeclaration, relatedFamilies } from '../src/actions/FamilyDeclaration'
import type { ActionsBootstrap } from '../src/actions/types'
import { setLanguage } from '../src/i18n'

const refused = new ActionHttpError('other', 409, 'trial-gate.family-declaration-required', 'Study may repeat an earlier trial family', [], {
  studyId: 'ohlcv-factor-quality',
  familyId: 'tf-bbbbbbbbbbbbbbbb',
  possibleRelatedFamilies: [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Do losers of the past week beat winners?' }],
})

test('only a declaration refusal turns into the declaration question', () => {
  assert.deepEqual(relatedFamilies(refused), [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Do losers of the past week beat winners?' }])
  assert.equal(relatedFamilies(new ActionHttpError('other', 409, 'trial-gate.budget-exhausted', 'spent')), null)
  assert.equal(relatedFamilies(new Error('x')), null)
})

test('the declaration asks same-or-new, naming each related family and its question', () => {
  setLanguage('zh')
  const html = renderToStaticMarkup(
    <FamilyDeclaration bootstrap={{} as ActionsBootstrap} projectId="p" studyId="ohlcv-factor-quality" families={relatedFamilies(refused) ?? []} onDeclared={() => {}} />,
  )
  assert.match(html, /这和已有的试验家族是同一个假设吗？/)
  assert.match(html, /与 tf-aaaaaaaaaaaaaaaa 是同一个假设/)
  assert.match(html, /Do losers of the past week beat winners\?/)
  assert.match(html, /新假设：单独计数/)
  assert.doesNotMatch(html, /记录声明/, 'nothing can be recorded before an answer is chosen and previewed')
  setLanguage('en')
})
