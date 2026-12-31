import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiRequest } from '../lib/api'
import { AuthContext } from './contexts'

const TOKEN_STORAGE_KEY = 'auth_token'

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '')
  const [user, setUser] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    setToken('')
    setUser(null)
  }, [])

  const api = useCallback(
    async (path, options = {}) => {
      try {
        return await apiRequest(path, { ...options, token })
      } catch (err) {
        if (err.status === 401) logout()
        throw err
      }
    },
    [token, logout],
  )

  useEffect(() => {
    if (!token || user) return undefined
    let active = true
    apiRequest('/auth/me', { token })
      .then((data) => {
        if (!active) return
        setLoadError('')
        setUser(data.user)
      })
      .catch((err) => {
        if (!active) return
        // Keep the session if the server is only unreachable.
        if (err.status === 401 || err.status === 404) logout()
        else setLoadError(err.message)
      })
    return () => {
      active = false
    }
  }, [token, user, attempt, logout])

  const authenticate = useCallback(async (path, body) => {
    const data = await apiRequest(path, { method: 'POST', body })
    localStorage.setItem(TOKEN_STORAGE_KEY, data.token)
    setLoadError('')
    setUser(data.user)
    setToken(data.token)
  }, [])

  const value = useMemo(
    () => ({
      user,
      loading: Boolean(token) && !user,
      loadError,
      retry: () => setAttempt((n) => n + 1),
      login: (body) => authenticate('/auth/login', body),
      register: (body) => authenticate('/auth/register', body),
      logout,
      api,
      can: (...permissions) => permissions.some((p) => user?.permissions?.includes(p)),
    }),
    [user, token, loadError, authenticate, logout, api],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
