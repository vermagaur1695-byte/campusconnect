# Campus Connects API

A Flask API for campus events and event registrations, backed by Supabase.

## API routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/` | API status and route list |
| `GET` | `/api/events` | List events |
| `GET` | `/api/events/<event_id>` | Get one event |
| `POST` | `/api/registrations` | Register a user for an event |
| `GET` | `/api/me/registrations?user_id=<uuid>` | List a user's registrations |
| `GET` | `/api/events/<event_id>/registrations` | List registrations for an event |

## Run locally

1. Use Python 3.13 and create a virtual environment in `backend`.
2. Install dependencies with `pip install -r requirements.txt`.
3. Copy `backend/.env.example` to `backend/.env` and fill in your Supabase project URL and publishable key.
4. Start the development server with `python app.py` from the `backend` directory.

The API uses `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Never commit `.env` or place service-role keys in browser-facing applications.

## Deploy to Render

The root `render.yaml` defines a Python web service rooted at `backend`. In Render, create a Blueprint from this repository, then provide `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` when prompted. Render installs `backend/requirements.txt` and starts the app with Gunicorn.

The `/` route is the configured health check. After deployment, use the service's `onrender.com` URL as the API base URL.
