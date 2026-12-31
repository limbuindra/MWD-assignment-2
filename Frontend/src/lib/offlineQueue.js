/**
 * Inspection records waiting to be sent, kept per user in localStorage so they
 * survive a reload. Each carries its own submissionId, so sending twice is safe.
 */
const storageKey = (userId) => `inspection_queue_${userId}`

export function readQueue(userId) {
  try {
    const items = JSON.parse(localStorage.getItem(storageKey(userId)) || '[]')
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

export function writeQueue(userId, items) {
  if (items.length) localStorage.setItem(storageKey(userId), JSON.stringify(items))
  else localStorage.removeItem(storageKey(userId))
}
