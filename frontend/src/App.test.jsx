import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const apiFns = vi.hoisted(() => ({
  users: vi.fn(), events: vi.fn(), myRegistrations: vi.fn(), eventRegistrations: vi.fn(),
  register: vi.fn(), deregister: vi.fn(), createEvent: vi.fn(), updateEvent: vi.fn(), deleteEvent: vi.fn(),
}))
vi.mock('./api.js', () => ({ api: apiFns }))

import App from './App.jsx'

const attendeeId = 'attendee-1'
const organizerId = 'organizer-1'
const eventId = 'event-1'

let database
function setupDatabase() {
  database = {
    users: [
      { id: attendeeId, email: 'student@campus.edu', role: 'attendee' },
      { id: organizerId, email: 'organizer@campus.edu', role: 'organizer' },
    ],
    events: [{ id: eventId, organizer_id: organizerId, title: 'Campus Robotics Night', capacity: 2, status: 'open', registered_count: 0 }],
    registrations: [],
  }
  apiFns.users.mockImplementation(async () => database.users.map((user) => ({ ...user })))
  apiFns.events.mockImplementation(async () => database.events.map((event) => ({ ...event })))
  apiFns.myRegistrations.mockImplementation(async (userId) => database.registrations.filter((row) => row.user_id === userId).map((row) => ({ ...row })))
  apiFns.eventRegistrations.mockImplementation(async (id) => database.registrations.filter((row) => row.event_id === id).map((row) => ({ ...row, users: database.users.find((user) => user.id === row.user_id) })))
  apiFns.register.mockImplementation(async (userId, id) => {
    const event = database.events.find((item) => item.id === id)
    if (event.status !== 'open') throw new Error('Registration for this event is closed')
    if (database.registrations.some((row) => row.event_id === id && row.user_id === userId)) throw new Error('You are already registered for this event')
    if (database.registrations.filter((row) => row.event_id === id).length >= event.capacity) throw new Error('This event is full')
    const row = { id: `registration-${database.registrations.length + 1}`, user_id: userId, event_id: id, created_at: '2026-12-30T08:00:00Z' }
    database.registrations.push(row)
    event.registered_count += 1
    return row
  })
  apiFns.deregister.mockImplementation(async (userId, id) => {
    database.registrations = database.registrations.filter((row) => row.user_id !== userId || row.event_id !== id)
    const event = database.events.find((item) => item.id === id)
    event.registered_count -= 1
    return { user_id: userId, event_id: id }
  })
  apiFns.createEvent.mockImplementation(async (userId, details) => {
    const event = { id: 'event-2', organizer_id: userId, registered_count: 0, ...details }
    database.events.push(event)
    return event
  })
  apiFns.updateEvent.mockImplementation(async (userId, id, details) => {
    const event = database.events.find((item) => item.id === id && item.organizer_id === userId)
    Object.assign(event, details)
    return { ...event }
  })
  apiFns.deleteEvent.mockImplementation(async (userId, id) => {
    database.events = database.events.filter((event) => event.id !== id || event.organizer_id !== userId)
    database.registrations = database.registrations.filter((row) => row.event_id !== id)
  })
}

beforeEach(() => {
  localStorage.clear()
  setupDatabase()
})
afterEach(() => cleanup())

describe('CampusConnect workflows', () => {
  it('lets a student register, see the registration, cancel, and release the seat', async () => {
    const user = userEvent.setup()
    render(<App />)

    const registerButton = await screen.findByRole('button', { name: /register now/i })
    await user.click(registerButton)
    expect(await screen.findByRole('button', { name: /registered · cancel/i })).toBeInTheDocument()
    expect(apiFns.register).toHaveBeenCalledWith(attendeeId, eventId)
    expect(await screen.findByText('1 / 2 registered')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'My registrations' }))
    expect(await screen.findByRole('heading', { name: 'Campus Robotics Night' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /registered · cancel/i }))
    await user.click(screen.getByRole('button', { name: 'Explore events' }))
    expect(await screen.findByRole('button', { name: /register now/i })).toBeInTheDocument()
    expect(apiFns.deregister).toHaveBeenCalledWith(attendeeId, eventId)
    expect(database.events[0].registered_count).toBe(0)
  })

  it('lets an organizer create, edit, close, inspect, reopen, and delete an event', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<App />)

    await screen.findByRole('heading', { name: 'Explore campus events' })
    await user.click(screen.getByRole('button', { name: 'Organizer' }))
    expect(await screen.findByRole('heading', { name: 'Organizer dashboard' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /create event/i }))
    await user.type(screen.getByLabelText('Event title'), 'Design systems workshop')
    await user.clear(screen.getByLabelText('Maximum capacity'))
    await user.type(screen.getByLabelText('Maximum capacity'), '12')
    await user.click(screen.getByRole('button', { name: 'Publish event' }))
    expect(await screen.findByText('Design systems workshop')).toBeInTheDocument()
    expect(apiFns.createEvent).toHaveBeenCalledWith(organizerId, { title: 'Design systems workshop', capacity: 12, status: 'open' })

    await user.click(screen.getByRole('button', { name: 'Manage events' }))
    const newEventCard = screen.getByText('Design systems workshop').closest('.manage-card')
    await user.click(within(newEventCard).getByRole('button', { name: 'Close registration' }))
    expect(await within(newEventCard).findByText('Closed')).toBeInTheDocument()
    expect(apiFns.updateEvent).toHaveBeenCalledWith(organizerId, 'event-2', { title: 'Design systems workshop', capacity: 12, status: 'closed' })

    await user.click(within(newEventCard).getByRole('button', { name: /participants/i }))
    const rosterDialog = await screen.findByRole('dialog', { name: 'Design systems workshop' })
    expect(within(rosterDialog).getByText('No registered students')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close participant list' }))

    await user.click(within(newEventCard).getByRole('button', { name: 'Reopen' }))
    await waitFor(() => expect(database.events.find((event) => event.id === 'event-2').status).toBe('open'))
    await user.click(within(newEventCard).getByRole('button', { name: /edit design systems workshop/i }))
    await user.clear(screen.getByLabelText('Event title'))
    await user.type(screen.getByLabelText('Event title'), 'Design systems lab')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Design systems lab' })).toBeInTheDocument()

    const editedCard = screen.getByText('Design systems lab').closest('.manage-card')
    await user.click(within(editedCard).getByRole('button', { name: /delete design systems lab/i }))
    await waitFor(() => expect(database.events.some((event) => event.id === 'event-2')).toBe(false))
    expect(apiFns.deleteEvent).toHaveBeenCalledWith(organizerId, 'event-2')
  })

  it('shows full and closed states and blocks student registration controls', async () => {
    database.events[0].registered_count = 2
    const view = render(<App />)
    expect(await screen.findByRole('button', { name: 'Event full' })).toBeDisabled()
    expect(apiFns.register).not.toHaveBeenCalled()

    view.unmount()
    database.events[0].registered_count = 0
    database.events[0].status = 'closed'
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Registration closed' })).toBeDisabled()
    expect(apiFns.register).not.toHaveBeenCalled()
  })
})
