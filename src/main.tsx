import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ThemeProvider } from './context/ThemeContext'
import { OfflineAppEntry } from './components/OfflineAppEntry'
import { registerOfflineShell } from './lib/offlineShell'
import { pruneIntegrityQueues } from './lib/teachingIntegrity'
import './index.css'
import './pages/public-audience.css'

const TeachingSebPage = lazy(() => import('./pages/TeachingSebPage'))
void registerOfflineShell()
try { pruneIntegrityQueues(localStorage) } catch { /* Storage may be unavailable; no answers are touched. */ }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      {location.pathname === '/exam' ? <Suspense fallback={<p>Завантаження тесту…</p>}><TeachingSebPage /></Suspense> : <OfflineAppEntry><App /></OfflineAppEntry>}
    </ThemeProvider>
  </React.StrictMode>,
)
