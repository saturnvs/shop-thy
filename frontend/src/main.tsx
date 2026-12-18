import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { PrefsProvider } from './prefs'
import { seasonalThemeActive } from './themes'
import { applyLite } from './lite'
import { initAudio } from './audio'
import './index.css'

const tg = window.Telegram?.WebApp
tg?.ready()
tg?.expand()
initAudio()
if (seasonalThemeActive()) document.documentElement.dataset.season = 'christmas'
applyLite()
// Header/background colors follow the selected theme (see applyTheme in themes.ts).

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PrefsProvider>
      <App />
    </PrefsProvider>
  </React.StrictMode>,
)
