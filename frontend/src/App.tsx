import { useState } from 'react'
import Landing from './Landing'
import Login, { type Session } from './Login'
import Operator from './Operator'
import ResidentPortal from './ResidentPortal'

type Page = 'landing' | 'login-dewa' | 'login-resident'

function loadSession(): Session | null {
  try {
    const s = localStorage.getItem('arif_session')
    return s ? JSON.parse(s) : null
  } catch { return null }
}

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession)
  const [page, setPage] = useState<Page>('landing')

  const login = (s: Session) => {
    setSession(s)
    try { localStorage.setItem('arif_session', JSON.stringify(s)) } catch { /* ignore */ }
  }
  const logout = () => {
    setSession(null)
    setPage('landing')
    try { localStorage.removeItem('arif_session') } catch { /* ignore */ }
  }

  if (session?.kind === 'dewa') return <Operator user={session.name} onLogout={logout} />
  if (session?.kind === 'resident') return <ResidentPortal session={session} onLogout={logout} />
  if (page === 'login-dewa') return <Login kind="dewa" onLogin={login} onBack={() => setPage('landing')} />
  if (page === 'login-resident') return <Login kind="resident" onLogin={login} onBack={() => setPage('landing')} />
  return <Landing go={setPage} />
}
