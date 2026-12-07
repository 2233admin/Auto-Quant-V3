import { translate, useLanguage } from '../i18n'
import { Info } from '../components/Info'
import { EXPRESSION_EXAMPLES, PANEL_COLUMNS, expressionSource } from './ideaEditor'

/** The "?" beside the formula mode: which names an expression may use and how Studio wraps it. The wrapper, columns and examples are read from ideaEditor. */
export function ExpressionHelp() {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  return (
    <Info label={tr('Expression reference', '表达式参考')}>
      <p>{tr('One pandas expression. Studio wraps it as the function below; the Python tab shows and edits the same source.', '一条 pandas 表达式。Studio 把它包成下面的函数；Python 页签显示并编辑同一份源码。')}</p>
      <pre className="cmd mono small" translate="no">{expressionSource('<expression>', '')}</pre>
      <p>
        <code translate="no">panel</code> {tr('— the Study’s bars in long form, one row per asset and timestamp.', '— 研究的 K 线（长表），每行一个资产和时间戳。')}{' '}
        <code translate="no">pd</code> {tr('— pandas.', '— pandas。')}{' '}
        {tr('Nothing else is predefined.', '没有其他预定义名称。')}
      </p>
      <p>{tr('Columns:', '列：')} <code translate="no">{PANEL_COLUMNS.join(', ')}</code></p>
      <p>{tr('Per-asset history, then a same-time cross-section:', '按资产计算历史，再按同一时间做截面：')}</p>
      {EXPRESSION_EXAMPLES.map((example) => <pre key={example} className="cmd mono small" translate="no">{example}</pre>)}
      <p>{tr('The result must align with panel’s index. Use only past rows: no negative shift, centred window or full-sample normalisation.', '结果必须与 panel 的索引对齐。只能使用过去的行：不能负向位移、居中窗口或全样本标准化。')}</p>
    </Info>
  )
}
