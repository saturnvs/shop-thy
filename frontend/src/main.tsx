import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { PrefsProvider } from './prefs'
import { seasonalThemeActive } from './themes'
import { applyLite, isLiteMode } from './lite'
import { initAudio } from './audio'
import { BootHandle, playBoot } from './boot'
import './index.css'

const tg = window.Telegram?.WebApp
tg?.ready()
tg?.expand()
initAudio()
if (seasonalThemeActive()) document.documentElement.dataset.season = 'christmas'
applyLite()

// THYAGO loading screen (index.html). It shows from the first paint; the shop starts when the user taps "Tap to enter".
const bootEl = document.getElementById('boot')
const bootStage = document.getElementById('boot-stage')
let boot: BootHandle | null = null
let appMounted = false
let appFailed = false

function mountApp() {
  if (appMounted) return
  appMounted = true
  boot?.destroy()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <PrefsProvider>
        <App onMe={(first) => { boot?.setGreeting(first); if (!appFailed) boot?.ready() }} onFail={() => { appFailed = true; boot?.ready() }} />
      </PrefsProvider>
    </React.StrictMode>,
  )
}

if (bootEl && bootStage) {
  const start = () => {
    boot?.destroy()
    boot = playBoot(bootStage, { lite: isLiteMode(), onEnter: () => {
      setTimeout(() => { bootEl.remove() }, 420)
      mountApp()
    } })
    // failsafe: go to the shop even if the start button was not tapped
    window.setTimeout(() => { if (!appMounted) mountApp() }, 95000)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
} else {
  mountApp()
}
