import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth'

/** Loads `path` (skipped when null) and keeps the old data on screen while reloading. */
export function useResource(path) {
  const { api } = useAuth()
  const [state, setState] = useState({ path: null, data: null, error: null })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!path) return undefined
    let active = true
    api(path)
      .then((data) => active && setState({ path, data, error: null }))
      .catch((error) => {
        if (!active) return
        setState((prev) => ({ path, data: prev.path === path ? prev.data : null, error }))
      })
    return () => {
      active = false
    }
  }, [api, path, tick])

  const reload = useCallback(() => setTick((n) => n + 1), [])
  const current = state.path === path
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: Boolean(path) && !current,
    reload,
  }
}
