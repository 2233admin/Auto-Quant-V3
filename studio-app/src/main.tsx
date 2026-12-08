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
import { applySignConvention, storedSignConvention } from './design/signConvention'
import { applyMotion, storedMotion } from './motion/motion'
import './motion/motion.css'
import './components/ui/ui.css'
// Print layout: after every screen layer so paper colours and the expanded flow win.
import './print.css'

applySignConvention(storedSignConvention())
applyMotion(storedMotion())
createRoot(document.getElementById('root')!).render(<App />)
