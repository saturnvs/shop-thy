import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

const tg = window.Telegram?.WebApp
tg?.ready()
tg?.expand()
try {
  tg?.setHeaderColor?.('#050507')
  tg?.setBackgroundColor?.('#050507')
} catch { /* older clients */ }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
