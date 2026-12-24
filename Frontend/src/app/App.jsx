import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import '../styles/App.css'

const TOKEN_STORAGE_KEY = 'auth_token'

function App() {
  const [health, setHealth] = useState({ state: 'checking', message: 'Checking API...' })
  const [email, setEmail] = useState('field.engineer@example.com')
  const [password, setPassword] = useState('Password123!')
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '')
  const [user, setUser] = useState(null)
  const [authError, setAuthError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let active = true

    async function checkHealth() {
      try {
        const data = await apiRequest('/health')
        if (!active) return
        setHealth({
          state: 'ok',
          message: `API: ${data.status} | DB: ${data.database}`,
        })
      } catch (err) {
        if (!active) return
        setHealth({
          state: 'error',
          message: err.message || 'Backend unreachable',
        })
      }
    }

    checkHealth()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!token) {
      return
    }

    let active = true
    async function loadMe() {
      try {
        const data = await apiRequest('/auth/me', { token })
        if (!active) return
        setUser(data.user)
        setAuthError('')
      } catch (err) {
        if (!active) return
        localStorage.removeItem(TOKEN_STORAGE_KEY)
        setToken('')
        setUser(null)
        setAuthError(err.message || 'Session expired')
      }
    }

    loadMe()
    return () => {
      active = false
    }
  }, [token])

  async function handleLogin(event) {
    event.preventDefault()
    setAuthError('')
    setSubmitting(true)

    try {
      const data = await apiRequest('/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token)
      setToken(data.token)
      setUser(data.user)
    } catch (err) {
      setAuthError(err.message || 'Login failed')
    } finally {
      setSubmitting(false)
    }
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    setToken('')
    setUser(null)
    setAuthError('')
  }

  return (
    <main className="app-container">
      <h1>Identity &amp; Access Portal</h1>

      <section className={`status-banner status-${health.state}`}>
        <strong>System Status:</strong> {health.message}
      </section>

      {user ? (
        <section className="card">
          <h2>Signed In</h2>
          <p><strong>Name:</strong> {user.fullName}</p>
          <p><strong>Email:</strong> {user.email}</p>
          <p><strong>Status:</strong> {user.accountStatus}</p>
          <p><strong>Roles:</strong> {user.roleNames?.join(', ') || user.roles?.join(', ')}</p>
          <button type="button" onClick={handleLogout}>
            Sign Out
          </button>
        </section>
      ) : (
        <form className="card" onSubmit={handleLogin}>
          <h2>Phase 1 Sign In</h2>

          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {authError ? <p className="error-text">{authError}</p> : null}

          <button type="submit" disabled={submitting}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      )}
    </main>
  )
}

export default App
