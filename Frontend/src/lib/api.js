const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5001/api'
).replace(/\/$/, '')

export async function apiRequest(path, { token, headers, body, ...options } = {}) {
  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    const error = new Error('Cannot reach the server. Check your connection and try again.')
    error.network = true
    throw error
  }

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(describeError(data, response.status))
    error.status = response.status
    error.details = data?.details ?? null
    throw error
  }

  return data
}

function describeError(data, status) {
  const message = data?.error || `Request failed (${status})`
  const issues = Array.isArray(data?.details)
    ? data.details.map((d) => d.message).filter(Boolean)
    : []
  // Requirement codes such as "(A09)" help developers, not people using the site.
  const text = message.replace(/\s*\((?:A|IN|FR)\d+[^)]*\)/g, '')
  return issues.length ? `${text}: ${issues.join('; ')}` : text
}
