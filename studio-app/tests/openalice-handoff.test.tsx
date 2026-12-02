import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { OpenAliceHandoffView } from '../src/pages/assistant/OpenAliceHandoff'

test('the assistant opens OpenAlice in a new tab, naming the desk state and the default-port fallback', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const desk = renderToStaticMarkup(<OpenAliceHandoffView link={{ url: 'http://127.0.0.1:3005/auto-quant/workspaces/aq-main', originSource: 'configured-port', workspaceId: 'aq-main' }} />)
    assert.match(desk, /href="http:\/\/127\.0\.0\.1:3005\/auto-quant\/workspaces\/aq-main" target="_blank" rel="noopener noreferrer"/)
    assert.match(desk, language === 'en' ? /Open in OpenAlice/ : /在 OpenAlice 中打开/)
    assert.doesNotMatch(desk, /AQ_OPENALICE_URL|No default AutoQuant desk|还没有设置默认/)
    const landing = renderToStaticMarkup(<OpenAliceHandoffView link={{ url: 'http://127.0.0.1:47331/auto-quant', originSource: 'default-port', workspaceId: null }} />)
    assert.match(landing, language === 'en' ? /No default AutoQuant desk is set/ : /还没有设置默认的 AutoQuant 工作区/)
    assert.match(landing, /AQ_OPENALICE_URL/)
    assert.match(landing, /openalice up/)
    assert.match(renderToStaticMarkup(<OpenAliceHandoffView link={null} />), language === 'en' ? /Loading…/ : /加载中/)
  }
  setLanguage('en')
})
