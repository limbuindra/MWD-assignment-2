import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readQueue, writeQueue } from '../lib/offlineQueue'
import { useAuth } from '../hooks/useAuth'
import { QueueContext } from './contexts'

const RETRY_MS = 20000

/** Mounted once per signed-in user (keyed by user id). */
export function QueueProvider({ children }) {
  const { user, api } = useAuth()
  const [items, setItems] = useState(() => readQueue(user.id))
  const [syncCount, setSyncCount] = useState(0)
  const running = useRef(null)

  const update = useCallback(
    (change) => {
      const next = change(readQueue(user.id))
      writeQueue(user.id, next)
      setItems(next)
    },
    [user.id],
  )

  const drain = useCallback(async () => {
    const results = {}
    for (const item of readQueue(user.id)) {
      if (item.error) continue
      try {
        const data = await api(`/inspections/${item.inspectionId}/submissions`, {
          method: 'POST',
          body: {
            submissionId: item.submissionId,
            baseSubmissionId: item.baseSubmissionId,
            payload: item.payload,
          },
        })
        results[item.submissionId] = { status: data.submission.sync_status }
        update((queue) => queue.filter((q) => q.submissionId !== item.submissionId))
      } catch (err) {
        // Unreachable, signed out or a server fault: keep the record and try again later.
        if (err.network || err.status === 401 || err.status >= 500) break
        results[item.submissionId] = { error: err.message }
        update((queue) =>
          queue.map((q) =>
            q.submissionId === item.submissionId ? { ...q, error: err.message } : q,
          ),
        )
      }
    }
    if (Object.keys(results).length) setSyncCount((n) => n + 1)
    return results
  }, [api, update, user.id])

  /** Runs one drain at a time; a call made meanwhile waits, then drains again. */
  const sync = useCallback(async () => {
    while (running.current) await running.current
    running.current = drain().finally(() => {
      running.current = null
    })
    return running.current
  }, [drain])

  const submit = useCallback(
    async ({ inspectionId, inspectionTitle, payload, latestSubmissionId }) => {
      const submissionId = crypto.randomUUID()
      update((queue) => {
        const previous = queue.findLast((q) => q.inspectionId === inspectionId && !q.error)
        return [
          ...queue,
          {
            submissionId,
            inspectionId,
            inspectionTitle,
            payload,
            baseSubmissionId: previous?.submissionId ?? latestSubmissionId ?? null,
          },
        ]
      })
      const results = await sync()
      return results[submissionId] || { queued: true }
    },
    [sync, update],
  )

  const discard = useCallback(
    (submissionId) => update((queue) => queue.filter((q) => q.submissionId !== submissionId)),
    [update],
  )

  const waiting = items.filter((i) => !i.error).length

  useEffect(() => {
    if (!waiting) return undefined
    const timer = setInterval(sync, RETRY_MS)
    window.addEventListener('online', sync)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', sync)
    }
  }, [waiting, sync])

  const value = useMemo(
    () => ({ items, waiting, syncCount, submit, sync, discard }),
    [items, waiting, syncCount, submit, sync, discard],
  )
  return <QueueContext value={value}>{children}</QueueContext>
}
