import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays, Check, ChevronDown, Compass, LayoutDashboard,
  LoaderCircle, LogIn, Menu, Plus, Search, Ticket, Users, X,
  Pencil, Trash2, UserRound, CircleX, CircleCheck, RefreshCw,
} from 'lucide-react'
import { api } from './api.js'

const roleFor = (role) => (role === 'organizer' ? 'organizer' : 'student')
const displayRole = (role) => (role === 'organizer' ? 'Organizer' : 'Student')
const eventOpen = (event) => event.status === 'open'

function App() {
  const [users, setUsers] = useState([])
  const [events, setEvents] = useState([])
  const [activeUserId, setActiveUserId] = useState(() => localStorage.getItem('campusconnect-user-id') || '')
  const [registrations, setRegistrations] = useState([])
  const [page, setPage] = useState('browse')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [registrationLoading, setRegistrationLoading] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mobileNav, setMobileNav] = useState(false)
  const [editorEvent, setEditorEvent] = useState(undefined)
  const [rosterEvent, setRosterEvent] = useState(null)
  const [roster, setRoster] = useState([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterError, setRosterError] = useState('')
  const noticeTimer = useRef(null)
  const selectedUser = users.find((user) => user.id === activeUserId) || null
  const role = selectedUser ? roleFor(selectedUser.role) : 'student'

  useEffect(() => {
    if (!selectedUser) return
    setPage((current) => {
      if (role === 'organizer' && !['overview', 'manage'].includes(current)) return 'overview'
      if (role === 'student' && !['browse', 'registrations'].includes(current)) return 'browse'
      return current
    })
  }, [role, selectedUser])

  const refreshCore = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true)
    try {
      const [nextUsers, nextEvents] = await Promise.all([api.users(), api.events()])
      setUsers(nextUsers)
      setEvents(nextEvents)
      setError('')
      setActiveUserId((current) => {
        const saved = current && nextUsers.some((user) => user.id === current)
          ? current
          : nextUsers.find((user) => user.role === 'attendee')?.id || nextUsers.find((user) => user.role === 'organizer')?.id || ''
        if (saved) localStorage.setItem('campusconnect-user-id', saved)
        return saved
      })
    } catch (loadError) {
      setError(loadError.message)
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshCore(true)
    const timer = window.setInterval(() => refreshCore(false), 15000)
    const onFocus = () => refreshCore(false)
    const onVisible = () => { if (document.visibilityState === 'visible') refreshCore(false) }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshCore])

  const refreshRegistrations = useCallback(async () => {
    if (!activeUserId || role !== 'student') {
      setRegistrations([])
      return
    }
    setRegistrationLoading(true)
    try {
      setRegistrations(await api.myRegistrations(activeUserId))
    } catch (loadError) {
      setError(loadError.message)
    } finally {
      setRegistrationLoading(false)
    }
  }, [activeUserId, role])

  useEffect(() => {
    refreshRegistrations()
    if (!activeUserId || role !== 'student') return undefined
    const timer = window.setInterval(refreshRegistrations, 15000)
    return () => window.clearInterval(timer)
  }, [refreshRegistrations, activeUserId, role])

  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  const showNotice = (message) => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3200)
  }

  const refreshAll = async () => {
    await refreshCore(false)
    if (role === 'student') await refreshRegistrations()
  }

  const setUser = (id) => {
    setActiveUserId(id)
    localStorage.setItem('campusconnect-user-id', id)
  }

  const switchRole = (nextRole) => {
    const currentRole = role === 'student' ? 'attendee' : 'organizer'
    const candidates = users.filter((user) => user.role === nextRole)
    const selected = candidates.find((user) => user.id === activeUserId)
      || (nextRole === currentRole ? selectedUser : null)
      || candidates[0]
    if (selected) setUser(selected.id)
    setPage(nextRole === 'organizer' ? 'overview' : 'browse')
  }

  const perform = async (action, message) => {
    setWorking(true)
    setError('')
    try {
      await action()
      await refreshAll()
      showNotice(message)
    } catch (actionError) {
      setError(actionError.message)
    } finally {
      setWorking(false)
    }
  }

  const register = (event) => perform(() => api.register(activeUserId, event.id), 'Registration confirmed')
  const deregister = (event) => perform(() => api.deregister(activeUserId, event.id), 'Registration cancelled and seat released')

  const saveEvent = async (formEvent, existing) => {
    formEvent.preventDefault()
    const form = new FormData(formEvent.currentTarget)
    const details = {
      title: String(form.get('title') || '').trim(),
      capacity: Number(form.get('capacity')),
      status: String(form.get('status') || 'open'),
    }
    setWorking(true)
    setError('')
    try {
      if (existing) await api.updateEvent(activeUserId, existing.id, details)
      else await api.createEvent(activeUserId, details)
      setEditorEvent(undefined)
      await refreshCore(false)
      showNotice(existing ? 'Event updated' : 'Event published')
    } catch (actionError) {
      setError(actionError.message)
    } finally {
      setWorking(false)
    }
  }

  const toggleEvent = (event) => perform(() => api.updateEvent(activeUserId, event.id, {
    title: event.title,
    capacity: event.capacity,
    status: eventOpen(event) ? 'closed' : 'open',
  }), eventOpen(event) ? 'Registration closed' : 'Event reopened')

  const removeEvent = (event) => {
    if (!window.confirm(`Delete “${event.title}” and all of its registrations?`)) return
    perform(() => api.deleteEvent(activeUserId, event.id), 'Event and registrations deleted')
  }

  const showRoster = async (event) => {
    setRosterEvent(event)
    setRoster([])
    setRosterError('')
    setRosterLoading(true)
    try {
      setRoster(await api.eventRegistrations(event.id))
    } catch (loadError) {
      setRosterError(loadError.message)
    } finally {
      setRosterLoading(false)
    }
  }

  const filteredEvents = useMemo(() => {
    const normalized = search.trim().toLowerCase()
    return events.filter((event) => !normalized || event.title.toLowerCase().includes(normalized))
  }, [events, search])
  const registrationIds = useMemo(() => new Set(registrations.map((item) => item.event_id)), [registrations])
  const organizerEvents = events.filter((event) => event.organizer_id === activeUserId)
  const pageTitles = {
    browse: 'Student · Explore events',
    registrations: 'Student · My registrations',
    overview: 'Organizer dashboard',
    manage: 'Manage events',
  }

  const navItems = role === 'student'
    ? [
        { id: 'browse', label: 'Explore events', Icon: Compass },
        { id: 'registrations', label: 'My registrations', Icon: Ticket },
      ]
    : [
        { id: 'overview', label: 'Dashboard', Icon: LayoutDashboard },
        { id: 'manage', label: 'Manage events', Icon: CalendarDays },
      ]

  const content = () => {
    if (loading) return <LoadingPanel label="Loading your campus events…" />
    if (!users.length) return <EmptyPanel icon={Users} title="No users found" text="Add attendee and organizer records to the existing users table to enable role switching." />
    if (!activeUserId) return <EmptyPanel icon={UserRound} title="Choose a workspace user" text="Select a user record to browse or manage campus events." />

    if (role === 'student' && page === 'registrations') {
      const myEvents = registrations.map((registration) => events.find((event) => event.id === registration.event_id)).filter(Boolean)
      return <StudentRegistrations events={myEvents} loading={registrationLoading} working={working} onDeregister={deregister} />
    }
    if (role === 'student') {
      return <StudentBrowse
        events={filteredEvents}
        search={search}
        setSearch={setSearch}
        registrationIds={registrationIds}
        loading={registrationLoading}
        working={working}
        onRegister={register}
        onDeregister={deregister}
        onRegistrations={() => setPage('registrations')}
      />
    }
    if (page === 'manage') {
      return <OrganizerManage
        events={organizerEvents}
        loading={working}
        onCreate={() => setEditorEvent(null)}
        onEdit={(event) => setEditorEvent(event)}
        onToggle={toggleEvent}
        onDelete={removeEvent}
        onRoster={showRoster}
      />
    }
    return <OrganizerOverview
      events={organizerEvents}
      onManage={() => setPage('manage')}
      onCreate={() => setEditorEvent(null)}
      onRoster={showRoster}
    />
  }

  const currentRoleUsers = users.filter((user) => user.role === (role === 'student' ? 'attendee' : 'organizer'))

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`} aria-label="Primary navigation">
        <div className="brand">
          <div className="brand-mark"><CalendarDays size={20} strokeWidth={2.5} /></div>
          <div><strong>CampusConnect</strong><span>University Events</span></div>
          <button className="icon-button close-nav" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={18} /></button>
        </div>
        <div className="workspace-chip"><span>Workspace</span><b>{displayRole(role)}</b></div>
        <nav className="side-nav" aria-label={`${displayRole(role)} menu`}>
          {navItems.map(({ id, label, Icon }) => (
            <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => { setPage(id); setMobileNav(false) }}>
              <Icon size={18} /><span>{label}</span>
              {id === 'registrations' && registrations.length > 0 && <small>{registrations.length}</small>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot"><CalendarDays size={18} /><div><strong>Live campus data</strong><span>Refreshes automatically</span></div></div>
      </aside>
      {mobileNav && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <div className="main-column">
        <header className="topbar">
          <div className="topbar-heading">
            <button className="icon-button menu-button" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button>
            <h1>{pageTitles[page] || pageTitles.browse}</h1>
          </div>
          <div className="topbar-controls">
            <span className="switch-label">Switch role</span>
            <div className="role-switch" aria-label="Switch role">
              <button aria-pressed={role === 'student'} className={role === 'student' ? 'selected' : ''} onClick={() => switchRole('student')}>Student</button>
              <button aria-pressed={role === 'organizer'} className={role === 'organizer' ? 'selected' : ''} onClick={() => switchRole('organizer')}>Organizer</button>
            </div>
            <label className="user-picker"><UserRound size={16} /><select aria-label="Current user" value={activeUserId} onChange={(event) => setUser(event.target.value)}>
              {currentRoleUsers.map((user) => <option key={user.id} value={user.id}>{user.email}</option>)}
            </select><ChevronDown size={14} /></label>
          </div>
        </header>
        <main className="main-content">
          <div className="mobile-title"><span>{displayRole(role)} workspace</span><h2>{page === 'browse' ? 'Explore campus events' : page === 'registrations' ? 'Your registrations' : page === 'manage' ? 'Manage your events' : 'Your organizer overview'}</h2></div>
          {error && <div className="alert alert-error" role="alert"><CircleX size={18} /><span>{error}</span><button className="alert-action" onClick={() => { setError(''); refreshAll() }}><RefreshCw size={15} /> Retry</button></div>}
          {content()}
        </main>
      </div>
      {editorEvent !== undefined && <EventEditor event={editorEvent} busy={working} error={error} onClose={() => { setEditorEvent(undefined); setError('') }} onSave={saveEvent} />}
      {rosterEvent && <RosterDialog event={rosterEvent} rows={roster} loading={rosterLoading} error={rosterError} onClose={() => setRosterEvent(null)} />}
      {notice && <div className="toast" role="status"><CircleCheck size={18} />{notice}</div>}
    </div>
  )
}

function LoadingPanel({ label }) {
  return <div className="loading-panel"><LoaderCircle className="spin" size={24} /><span>{label}</span></div>
}

function EmptyPanel({ icon: Icon, title, text }) {
  return <div className="empty-panel"><span className="empty-icon"><Icon size={24} /></span><h3>{title}</h3><p>{text}</p></div>
}

function StatCard({ label, value, detail, tone = 'purple', icon: Icon }) {
  return <article className="stat-card"><div><span className="stat-label">{label}</span><strong>{value}</strong><p>{detail}</p></div><span className={`stat-icon ${tone}`}><Icon size={20} /></span></article>
}

function Capacity({ event }) {
  const registered = Number(event.registered_count || 0)
  const capacity = Number(event.capacity || 0)
  const remaining = Math.max(capacity - registered, 0)
  const percent = capacity ? Math.min(100, Math.round((registered / capacity) * 100)) : 0
  return <div className="capacity-block"><div className="capacity-copy"><span>{registered} / {capacity} registered</span><b>{remaining} {remaining === 1 ? 'seat' : 'seats'} left</b></div><div className="capacity-track"><span style={{ width: `${percent}%` }} /></div></div>
}

function StudentBrowse({ events, search, setSearch, registrationIds, working, onRegister, onDeregister, onRegistrations }) {
  return <>
    <section className="page-intro"><div><p className="eyebrow">Discover your next campus moment</p><h2>Explore campus events</h2><p>Browse what’s happening and reserve your place in a few clicks.</p></div><button className="button secondary" onClick={onRegistrations}><Ticket size={17} /> My registrations</button></section>
    <section className="toolbar"><label className="search-box"><Search size={17} /><input aria-label="Search events" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search event titles…" /></label><span className="result-count">{events.length} {events.length === 1 ? 'event' : 'events'} shown</span></section>
    {events.length ? <div className="event-grid">{events.map((event) => <EventCard key={event.id} event={event} registered={registrationIds.has(event.id)} working={working} onRegister={onRegister} onDeregister={onDeregister} />)}</div> : <EmptyPanel icon={Compass} title="No matching events" text="Try a different event title or check again after an organizer publishes a new event." />}
  </>
}

function EventCard({ event, registered, working, onRegister, onDeregister }) {
  const isOpen = eventOpen(event)
  const full = Number(event.registered_count || 0) >= Number(event.capacity || 0)
  return <article className="event-card">
    <div className="event-card-top"><span className="event-mark"><CalendarDays size={21} /></span><span className={`status-pill ${isOpen ? 'status-open' : 'status-closed'}`}>{isOpen ? 'Open for registration' : 'Closed'}</span></div>
    <div className="event-card-body"><h3>{event.title}</h3><p className="event-organizer">Campus event</p><Capacity event={event} />
      <div className="event-card-actions">
        {registered ? <button className="button success" disabled={working} onClick={() => onDeregister(event)}><Check size={16} /> Registered · Cancel</button>
          : <button className="button primary" disabled={working || !isOpen || full} onClick={() => onRegister(event)}>{!isOpen ? 'Registration closed' : full ? 'Event full' : <><LogIn size={16} /> Register now</>}</button>}
      </div>
    </div>
  </article>
}

function StudentRegistrations({ events, loading, working, onDeregister }) {
  return <>
    <section className="page-intro"><div><p className="eyebrow">Your campus calendar</p><h2>My registrations</h2><p>Review the events you’ve joined. Cancelling a registration releases its seat.</p></div><span className="count-chip"><Ticket size={16} /> {events.length} active</span></section>
    {loading && <div className="inline-loading"><LoaderCircle size={17} className="spin" /> Refreshing registrations…</div>}
    {events.length ? <div className="event-grid">{events.map((event) => <EventCard key={event.id} event={event} registered working={working} onDeregister={onDeregister} />)}</div> : !loading && <EmptyPanel icon={Ticket} title="No registrations yet" text="Explore the event list and register for something that interests you." />}
  </>
}

function OrganizerOverview({ events, onManage, onCreate, onRoster }) {
  const openCount = events.filter(eventOpen).length
  const closedCount = events.length - openCount
  const participantCount = events.reduce((sum, event) => sum + Number(event.registered_count || 0), 0)
  return <>
    <section className="stats-grid">
      <StatCard label="Total events" value={events.length} detail="Managed by your account" icon={CalendarDays} />
      <StatCard label="Total participants" value={participantCount} detail="Across your campus events" tone="cyan" icon={Users} />
      <StatCard label="Open events" value={openCount} detail="Accepting registrations" tone="blue" icon={LogIn} />
      <StatCard label="Closed events" value={closedCount} detail="Not accepting registrations" tone="green" icon={CircleCheck} />
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h2>Managed events</h2><p>Track capacity and open participant rosters.</p></div><div className="panel-actions"><button className="button secondary" onClick={onManage}>Manage all</button><button className="button primary" onClick={onCreate}><Plus size={17} /> Create event</button></div></div>
      <EventTable events={events.slice(0, 5)} onRoster={onRoster} onManage={onManage} />
    </section>
  </>
}

function EventTable({ events, onRoster, onManage }) {
  if (!events.length) return <EmptyPanel icon={CalendarDays} title="No events yet" text="Publish an event to start sharing it with students." />
  return <div className="table-wrap"><table><thead><tr><th>Event name</th><th>Registered</th><th>Status</th><th>Participants</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}><td><strong>{event.title}</strong></td><td>{event.registered_count || 0} / {event.capacity}</td><td><span className={`status-pill ${eventOpen(event) ? 'status-open' : 'status-closed'}`}>{eventOpen(event) ? 'Open' : 'Closed'}</span></td><td><button className="button table-button" onClick={() => onRoster(event)}><Users size={15} /> View participants</button></td></tr>)}</tbody></table><button className="table-more" onClick={onManage}>Open event management <ChevronDown size={15} /></button></div>
}

function OrganizerManage({ events, loading, onCreate, onEdit, onToggle, onDelete, onRoster }) {
  return <>
    <section className="page-intro"><div><p className="eyebrow">Organizer workspace</p><h2>Manage events</h2><p>Create and update event listings, capacity, registration status, and participant rosters.</p></div><button className="button primary" onClick={onCreate}><Plus size={17} /> Create event</button></section>
    {loading && <div className="inline-loading"><LoaderCircle size={17} className="spin" /> Saving changes…</div>}
    {events.length ? <div className="manage-list">{events.map((event) => <article className="manage-card" key={event.id}>
      <div className="manage-card-title"><span className="event-mark"><CalendarDays size={20} /></span><div><h3>{event.title}</h3><span className={`status-pill ${eventOpen(event) ? 'status-open' : 'status-closed'}`}>{eventOpen(event) ? 'Open' : 'Closed'}</span></div></div>
      <div className="manage-capacity"><strong>{event.registered_count || 0}<span> / {event.capacity}</span></strong><small>registered · {Math.max(Number(event.capacity) - Number(event.registered_count || 0), 0)} seats available</small></div>
      <div className="manage-actions"><button className="button table-button" onClick={() => onRoster(event)}><Users size={15} /> Participants</button><button className="icon-button bordered" aria-label={`Edit ${event.title}`} onClick={() => onEdit(event)}><Pencil size={16} /></button><button className="button table-button" onClick={() => onToggle(event)}>{eventOpen(event) ? 'Close registration' : 'Reopen'}</button><button className="icon-button bordered danger-icon" aria-label={`Delete ${event.title}`} onClick={() => onDelete(event)}><Trash2 size={16} /></button></div>
    </article>)}</div> : <EmptyPanel icon={CalendarDays} title="No events yet" text="Create an event and students will see it in their explore page." />}
  </>
}

function EventEditor({ event, busy, error, onClose, onSave }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(mouseEvent) => { if (mouseEvent.target === mouseEvent.currentTarget) onClose() }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="event-editor-title">
    <header className="modal-header"><div><p className="eyebrow">Organizer tools</p><h2 id="event-editor-title">{event ? 'Edit event' : 'Create campus event'}</h2><p>Event fields match the current Supabase schema.</p></div><button className="icon-button bordered" aria-label="Close event form" onClick={onClose}><X size={18} /></button></header>
    {error && <div className="alert alert-error modal-error" role="alert"><CircleX size={17} />{error}</div>}
    <form className="event-form" onSubmit={(formEvent) => onSave(formEvent, event)}>
      <label>Event title<input autoFocus name="title" required maxLength="160" defaultValue={event?.title || ''} placeholder="e.g. Campus robotics showcase" /></label>
      <label>Maximum capacity<input name="capacity" required type="number" min="1" step="1" defaultValue={event?.capacity ?? 80} /></label>
      <label>Registration status<select name="status" defaultValue={event?.status || 'open'}><option value="open">Open for registration</option><option value="closed">Closed</option></select></label>
      <p className="form-hint">Reducing capacity below the current applicant count is blocked. Event deletion also removes its registrations.</p>
      <footer className="modal-footer"><button className="button secondary" type="button" onClick={onClose}>Cancel</button><button className="button primary" type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{event ? 'Save changes' : 'Publish event'}</button></footer>
    </form>
  </section></div>
}

function RosterDialog({ event, rows, loading, error, onClose }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(mouseEvent) => { if (mouseEvent.target === mouseEvent.currentTarget) onClose() }}><section className="modal roster-modal" role="dialog" aria-modal="true" aria-labelledby="roster-title">
    <header className="modal-header"><div><p className="eyebrow">Participant roster</p><h2 id="roster-title">{event.title}</h2><p>{rows.length} registered · capacity {event.capacity}</p></div><button className="icon-button bordered" aria-label="Close participant list" onClick={onClose}><X size={18} /></button></header>
    <div className="roster-content">{loading ? <LoadingPanel label="Loading registered students…" /> : error ? <div className="alert alert-error"><CircleX size={17} />{error}</div> : rows.length ? <div className="roster-list">{rows.map((row) => <div className="roster-row" key={row.id}><span className="avatar"><UserRound size={17} /></span><div><strong>{row.users?.email || 'Student email unavailable'}</strong><span>Registered {row.created_at ? new Date(row.created_at).toLocaleString() : 'recently'}</span></div><span className="status-pill status-open">Registered</span></div>)}</div> : <EmptyPanel icon={Users} title="No registered students" text="The roster will update when students register." />}</div>
    <footer className="modal-footer"><button className="button secondary" onClick={onClose}>Close</button></footer>
  </section></div>
}

export default App
