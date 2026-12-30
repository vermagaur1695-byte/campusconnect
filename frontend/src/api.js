const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    })
  } catch {
    throw new Error('Could not reach the API. Check the backend URL and try again.')
  }

  if (response.status === 204) return null
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(body.error || body.details || `Request failed (${response.status})`)
  }
  return body
}

const json = (method, body) => ({ method, body: JSON.stringify(body) })
const query = (params) => `?${new URLSearchParams(params)}`

export const api = {
  users: () => request('/api/users'),
  events: () => request('/api/events'),
  myRegistrations: (userId) => request(`/api/me/registrations${query({ user_id: userId })}`),
  eventRegistrations: (eventId) => request(`/api/events/${eventId}/registrations`),
  register: (userId, eventId) => request('/api/registrations', json('POST', { user_id: userId, event_id: eventId })),
  deregister: (userId, eventId) => request(`/api/registrations/${eventId}${query({ user_id: userId })}`, { method: 'DELETE' }),
  createEvent: (organizerId, event) => request('/api/events', json('POST', { ...event, organizer_id: organizerId })),
  updateEvent: (organizerId, eventId, event) => request(`/api/events/${eventId}`, json('PATCH', { ...event, organizer_id: organizerId })),
  deleteEvent: (organizerId, eventId) => request(`/api/events/${eventId}${query({ organizer_id: organizerId })}`, { method: 'DELETE' }),
}
