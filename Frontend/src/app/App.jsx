import { useEffect, useState } from 'react'
import { apiRequest } from '../lib/api'
import '../styles/App.css'

const TOKEN_STORAGE_KEY = 'auth_token'

function App() {
  const [health, setHealth] = useState({ state: 'checking', message: 'Checking API...' })
  const [availableRoles, setAvailableRoles] = useState([])
  const [authMode, setAuthMode] = useState('login')
  const [fullName, setFullName] = useState('')
  const [roleCode, setRoleCode] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '')
  const [user, setUser] = useState(null)
  const [roleAccess, setRoleAccess] = useState([])
  const [testResults, setTestResults] = useState({})
  const [projectId, setProjectId] = useState('')
  const [clientId, setClientId] = useState('')
  const [accessDecision, setAccessDecision] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [isolatedResources, setIsolatedResources] = useState(null)
  const [authError, setAuthError] = useState('')
  const [authSuccess, setAuthSuccess] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let active = true

    async function loadInitialData() {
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

      try {
        const rolesData = await apiRequest('/auth/roles')
        if (!active) return
        const roles = rolesData.roles || []
        setAvailableRoles(roles)
        if (roles.length > 0) {
          setRoleCode((prev) => prev || roles[0].code)
        }
      } catch {
        if (!active) return
        setAvailableRoles([])
      }
    }

    loadInitialData()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!token) return

    let active = true
    async function loadSession() {
      try {
        const [meData, rolesData] = await Promise.all([
          apiRequest('/auth/me', { token }),
          apiRequest('/roles/me', { token }),
        ])
        if (!active) return
        setUser(meData.user)
        setRoleAccess(rolesData.access || [])
        setAuthError('')
      } catch (err) {
        if (!active) return
        localStorage.removeItem(TOKEN_STORAGE_KEY)
        setToken('')
        setUser(null)
        setRoleAccess([])
        setTestResults({})
        setAuthError(err.message || 'Session expired')
      }
    }

    loadSession()
    return () => {
      active = false
    }
  }, [token])

  async function handleSubmitAuth(event) {
    event.preventDefault()
    setAuthError('')
    setAuthSuccess('')
    setSubmitting(true)
    setTestResults({})
    setAccessDecision(null)
    setIsolatedResources(null)

    try {
      if (authMode === 'register') {
        const data = await apiRequest('/auth/register', {
          method: 'POST',
          body: {
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            roleCode: roleCode || 'FIELD_ENGINEER',
          },
        })
        localStorage.setItem(TOKEN_STORAGE_KEY, data.token)
        setToken(data.token)
        setUser(data.user)
        setPassword('')
        setAuthSuccess('Account created and signed in.')
      } else {
        const data = await apiRequest('/auth/login', {
          method: 'POST',
          body: { email: email.trim(), password },
        })
        localStorage.setItem(TOKEN_STORAGE_KEY, data.token)
        setToken(data.token)
        setUser(data.user)
        setPassword('')
      }
    } catch (err) {
      const firstDetail = err.details?.[0]?.message
      setAuthError(firstDetail ? `${err.message}: ${firstDetail}` : err.message || 'Authentication failed')
    } finally {
      setSubmitting(false)
    }
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    setToken('')
    setUser(null)
    setRoleAccess([])
    setTestResults({})
    setAccessDecision(null)
    setIsolatedResources(null)
    setAuthError('')
    setAuthSuccess('')
  }

  async function handleAccessCheck(event) {
    event.preventDefault()
    const params = new URLSearchParams()
    if (projectId.trim()) params.set('projectId', projectId.trim())
    if (clientId.trim()) params.set('clientId', clientId.trim())
    const queryString = params.toString()
    try {
      const data = await apiRequest(
        `/identity/access-check${queryString ? `?${queryString}` : ''}`,
        { token },
      )
      setAccessDecision(data)
    } catch (err) {
      setAccessDecision({ decision: 'DENY', failedReasons: [err.message] })
    }
  }

  async function handleResourceSearch(event) {
    event.preventDefault()
    const params = new URLSearchParams()
    if (searchQuery.trim()) params.set('q', searchQuery.trim())
    const queryString = params.toString()
    const data = await apiRequest(
      `/identity/resources${queryString ? `?${queryString}` : ''}`,
      { token },
    )
    setIsolatedResources(data)
  }

  async function testRoleEndpoint(item) {
    const apiPath = item.path.replace(/^\/api/, '')
    try {
      const data = await apiRequest(apiPath, { token })
      setTestResults((prev) => ({
        ...prev,
        [item.key]: { status: 200, allowed: true, message: data.message || 'Allowed' },
      }))
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [item.key]: {
          status: err.status || 403,
          allowed: false,
          message: err.message || 'Denied',
        },
      }))
    }
  }

  async function testAllEndpoints() {
    await Promise.all(roleAccess.map((item) => testRoleEndpoint(item)))
  }

  return (
    <main className="app-container">
      <h1>Asterion Nexus — Identity &amp; Access</h1>

      <section className={`status-banner status-${health.state}`}>
        <strong>System Status:</strong> {health.message}
      </section>

      {user ? (
        <>
          <section className="card">
            <div className="card-header">
              <h2>Signed In</h2>
              <button type="button" className="btn-secondary" onClick={handleLogout}>
                Sign Out
              </button>
            </div>
            {authSuccess ? <p className="result-allow">{authSuccess}</p> : null}
            <p><strong>Name:</strong> {user.fullName}</p>
            <p><strong>Email:</strong> {user.email}</p>
            <p><strong>Roles:</strong> {user.roleNames?.join(', ') || user.roles?.join(', ')}</p>
            <p>
              <strong>Permissions:</strong>{' '}
              {user.permissions?.length ? user.permissions.join(', ') : 'None'}
            </p>
          </section>

          <section className="card">
            <h2>Access Decision Engine (A01 / A02)</h2>
            <form className="inline-form" onSubmit={handleAccessCheck}>
              <input
                type="text"
                placeholder="Project ID (optional, e.g. PRJ-001)"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              />
              <input
                type="text"
                placeholder="Client ID (optional, e.g. CLT-001)"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
              <button type="submit">Check Access</button>
            </form>
            {accessDecision ? (
              <div className={accessDecision.allowed ? 'result-box allow' : 'result-box deny'}>
                <strong>Decision: {accessDecision.decision}</strong>
                <span> | canView: {String(Boolean(accessDecision.canView))}</span>
                <span> | canReuse: {String(Boolean(accessDecision.canReuse))}</span>
                {accessDecision.failedReasons?.length ? (
                  <p className="role-desc">{accessDecision.failedReasons.join('; ')}</p>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="card">
            <h2>Metadata-Isolated Search (A21)</h2>
            <form className="inline-form" onSubmit={handleResourceSearch}>
              <input
                type="text"
                placeholder="Search title (leave blank for all authorized)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <button type="submit">Search</button>
            </form>
            {isolatedResources ? (
              <div>
                <p><strong>Authorized Result Count:</strong> {isolatedResources.totalCount}</p>
                <p className="role-desc">
                  Suggestions: {isolatedResources.suggestions.join(' | ') || 'None'}
                </p>
                <ul className="role-list">
                  {isolatedResources.items.map((res) => (
                    <li key={res.id} className="role-item">
                      <div>
                        <strong>{res.title}</strong>
                        <div className="role-desc">
                          {res.projectId} / {res.clientId} — canView: {String(res.canView)}, canReuse: {String(res.canReuse)}
                        </div>
                        <div className="role-desc">{res.specialistHistory}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section className="card">
            <div className="card-header">
              <h2>Role-Based Access Check</h2>
              <button type="button" onClick={testAllEndpoints}>
                Test All Endpoints
              </button>
            </div>
            <ul className="role-list">
              {roleAccess.map((item) => {
                const result = testResults[item.key]
                return (
                  <li key={item.key} className="role-item">
                    <div>
                      <strong>{item.roleName}</strong>{' '}
                      <code className="endpoint-code">GET {item.path}</code>
                      <div className="role-desc">
                        Required: {item.allowedRoles.join(', ')}
                      </div>
                      {result ? (
                        <div className={result.allowed ? 'result-allow' : 'result-deny'}>
                          HTTP {result.status} — {result.message}
                        </div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() => testRoleEndpoint(item)}
                    >
                      Test
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        </>
      ) : (
        <form className="card" onSubmit={handleSubmitAuth}>
          <div className="card-header">
            <h2>{authMode === 'register' ? 'Create Account' : 'Sign In'}</h2>
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => {
                setAuthMode((m) => (m === 'login' ? 'register' : 'login'))
                setAuthError('')
                setAuthSuccess('')
              }}
            >
              {authMode === 'login' ? 'Create Account' : 'Back to Sign In'}
            </button>
          </div>

          {authMode === 'register' ? (
            <>
              <label htmlFor="full-name">Full Name</label>
              <input
                id="full-name"
                type="text"
                placeholder="Enter your full name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                minLength={2}
              />

              <label htmlFor="role-code">Role</label>
              <select
                id="role-code"
                value={roleCode}
                onChange={(e) => setRoleCode(e.target.value)}
                required
                disabled={availableRoles.length === 0}
              >
                {availableRoles.length === 0 ? (
                  <option value="">No roles loaded</option>
                ) : (
                  availableRoles.map((role) => (
                    <option key={role.code} value={role.code}>
                      {role.name}
                    </option>
                  ))
                )}
              </select>
            </>
          ) : null}

          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            placeholder="you@example.com"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            placeholder={authMode === 'register' ? 'At least 8 characters' : 'Enter your password'}
            autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={authMode === 'register' ? 8 : 1}
          />

          {authError ? <p className="error-text">{authError}</p> : null}

          <button type="submit" disabled={submitting}>
            {submitting
              ? 'Please wait...'
              : authMode === 'register'
                ? 'Register'
                : 'Sign In'}
          </button>
        </form>
      )}
    </main>
  )
}

export default App
