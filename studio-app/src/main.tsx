import { createRoot } from 'react-dom/client'
import '@fontsource-variable/noto-sans-sc/wght.css'
import './design/fonts/fonts.css'
import './design/base.css'
import './design/tokens.css'
import './shell/shell.css'
import './pages/pages.css'
import './design/layout.css'
import './actions/actions.css'
import App from './App'
import './design/foundation.css'
import './design/direction-h.css'
import './design/batch2-sign.css'
import './design/batch2-library.css'
import './design/batch2-runs.css'
import './design/batch2-rhythm.css'
import { applySignConvention, storedSignConvention } from './design/signConvention'
import { applyMotion, storedMotion } from './motion/motion'
import './motion/motion.css'
// Panda alignment layer: last, so it overrides the direction-H decoration above.
import './design/panda-align.css'
// Print layout: after every screen layer so paper colours and the expanded flow win.
import './print.css'

applySignConvention(storedSignConvention())
applyMotion(storedMotion())
createRoot(document.getElementById('root')!).render(<App />)
