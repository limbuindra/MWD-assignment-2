import { use, useCallback, useState } from 'react'
import { ToastContext } from '../context/contexts'

/** Runs a change, exposing busy and error state and confirming success. */
export function useAction() {
  const notify = use(ToastContext)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const run = useCallback(
    async (task, success) => {
      setBusy(true)
      setError(null)
      try {
        const result = await task()
        const message = typeof success === 'function' ? success(result) : success
        if (message) notify(message)
        return { ok: true, result }
      } catch (err) {
        setError(err)
        return { ok: false, error: err }
      } finally {
        setBusy(false)
      }
    },
    [notify],
  )

  return { run, busy, error, clearError: useCallback(() => setError(null), []) }
}
