# CampusConnect

CampusConnect is a React event hub and Flask API backed by the existing Supabase `events`, `registrations`, and `users` tables. The interface supports attendee and organizer workspaces and follows the supplied Stitch design system.

## Existing database fields used

- `events`: `id`, `title`, `capacity`, `status`, `organizer_id`
- `registrations`: `id`, `event_id`, `user_id`, `created_at`
- `users`: `id`, `email`, `role` (`attendee` or `organizer`)

The application does not assume description, date, venue, category, or image columns that are absent from this schema.

## Supabase setup

Before using registrations or organizer edits/deletes, run [`backend/supabase/migrations/202612300001_event_workflows.sql`](backend/supabase/migrations/202612300001_event_workflows.sql) in the Supabase SQL Editor. The RPC functions take a row lock on the event while registering, deregistering, changing capacity/status, and deleting an event. This serializes simultaneous seat changes and prevents duplicate registrations and overbooking across API workers.

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the Flask backend. The publishable key is used only by the backend. Keep `.env` out of GitHub and do not use a service-role key in the browser.

## Run locally

1. Copy `backend/.env.example` to `backend/.env` and add the Supabase project URL and publishable key.
2. In `backend`, create a Python 3.13 virtual environment, install `requirements.txt`, then run `python app.py`. The API listens on port `10000` by default.
3. In `frontend`, run `npm ci`, copy `.env.example` to `.env.local` if needed, then run `npm run dev`.
4. Vite proxies `/api` requests to `http://127.0.0.1:10000` during local development. Set `VITE_API_BASE_URL` to a deployed backend URL when running the frontend elsewhere.

## Render deployment

The root `render.yaml` defines the Flask API and React static site. Create or sync a Render Blueprint and provide:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the API service.
- `VITE_API_BASE_URL` for the frontend build, set to the public HTTPS URL of the Flask service.

The API's `/` route is its health check. The frontend polls the API every 15 seconds and refreshes on focus/visibility, so event counts and registration changes propagate without a Realtime setup.

## Available actions

Attendees can browse/search events, register, view registrations, and cancel registrations. Organizers can publish, edit, close/reopen, and delete their own events, and view applicant counts and the participant email roster.

There is intentionally no authentication. The role switcher selects existing rows from `users`; user IDs supplied to the API are not proof of identity. Do not expose this unauthenticated application to sensitive or private participant data.
