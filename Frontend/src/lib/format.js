/** SQLite timestamps are UTC without a zone marker; ISO strings already carry one. */
export function parseDate(value) {
  if (!value) return null
  const text = String(value)
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDate(value) {
  const date = parseDate(value)
  return date ? dateFormat.format(date) : 'Not set'
}

export function formatDateTime(value) {
  const date = parseDate(value)
  return date ? dateTimeFormat.format(date) : 'Not set'
}

export function formatRange(start, end) {
  return `${formatDateTime(start)} to ${formatDateTime(end)}`
}

/** Value for a datetime-local input, in the viewer's own time zone. */
export function toLocalInput(value) {
  const date = value instanceof Date ? value : parseDate(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

export function daysFromNow(days, hour) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hour, 0, 0, 0)
  return date
}

export function shortHash(hash) {
  return hash ? hash.slice(0, 10) : 'none'
}

export function sentence(code) {
  const text = String(code || '').replaceAll('_', ' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function scopeLabel(record) {
  const parts = [record.project_id, record.client_id].filter(Boolean)
  return parts.length ? parts.join(' / ') : 'All staff'
}

export function plural(count, one, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

/** "a, b" becomes ["a", "b"]. */
export function splitList(text) {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}
