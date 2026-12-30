"""Flask API for campus events and registrations.

Identity is intentionally unauthenticated: callers provide a user UUID in the
request. This is suitable only when the API and data are intended to be public.
"""

import os
from uuid import UUID

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client


load_dotenv()

app = Flask(__name__)

supabase_url = os.environ.get("SUPABASE_URL")
supabase_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
if not supabase_url or not supabase_key:
    raise RuntimeError("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set")

supabase: Client = create_client(supabase_url, supabase_key)


@app.after_request
def add_cors_headers(response):
    """Allow browser clients from any origin to call the API."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Accept"
    response.headers["Access-Control-Max-Age"] = "86400"
    return response


@app.route("/<path:path>", methods=["OPTIONS"])
@app.route("/", methods=["OPTIONS"])
def cors_preflight(path=""):
    """Answer browser preflight requests, including unknown paths."""
    return "", 204


def valid_uuid(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return None


@app.errorhandler(APIError)
def handle_database_error(error):
    return jsonify({"error": "Database request failed", "details": error.message}), 500


@app.get("/")
def index():
    return jsonify({"message": "Campus events API", "endpoints": [
        "GET /api/events",
        "GET /api/events/<id>",
        "POST /api/registrations",
        "GET /api/me/registrations?user_id=<uuid>",
        "GET /api/events/<id>/registrations",
    ]})


@app.get("/api/events")
def list_events():
    result = supabase.table("events").select("*").execute()
    return jsonify(result.data)


@app.get("/api/events/<event_id>")
def get_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "event id must be a valid UUID"}), 400

    result = supabase.table("events").select("*").eq("id", event_id).limit(1).execute()
    if not result.data:
        return jsonify({"error": "Event not found"}), 404
    return jsonify(result.data[0])


@app.post("/api/registrations")
def create_registration():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400

    user_id = valid_uuid(payload.get("user_id"))
    event_id = valid_uuid(payload.get("event_id"))
    if not user_id or not event_id:
        return jsonify({"error": "user_id and event_id must be valid UUIDs"}), 400

    event_result = supabase.table("events").select("id, capacity").eq("id", event_id).limit(1).execute()
    if not event_result.data:
        return jsonify({"error": "Event not found"}), 404

    duplicate = (
        supabase.table("registrations").select("id").eq("user_id", user_id)
        .eq("event_id", event_id).limit(1).execute()
    )
    if duplicate.data:
        return jsonify({"error": "User is already registered for this event"}), 409

    capacity = event_result.data[0].get("capacity")
    if capacity is not None:
        count_result = (
            supabase.table("registrations").select("id", count="exact")
            .eq("event_id", event_id).execute()
        )
        if (count_result.count or 0) >= capacity:
            return jsonify({"error": "Event is full"}), 409

    inserted = supabase.table("registrations").insert({
        "user_id": user_id,
        "event_id": event_id,
    }).execute()
    return jsonify(inserted.data[0]), 201


@app.get("/api/me/registrations")
def current_user_registrations():
    # Without authentication, user_id is supplied by the caller and is not verified.
    user_id = valid_uuid(request.args.get("user_id"))
    if not user_id:
        return jsonify({"error": "Provide a valid user_id query parameter"}), 400

    result = (
        supabase.table("registrations").select("*, events(*)")
        .eq("user_id", user_id).execute()
    )
    return jsonify(result.data)


@app.get("/api/events/<event_id>/registrations")
def event_registrations(event_id):
    # This endpoint is public because the requested API has no authorization.
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "event id must be a valid UUID"}), 400

    event_result = supabase.table("events").select("id").eq("id", event_id).limit(1).execute()
    if not event_result.data:
        return jsonify({"error": "Event not found"}), 404

    result = (
        supabase.table("registrations").select(
            "id, user_id, event_id, created_at, users(email)"
        )
        .eq("event_id", event_id).execute()
    )
    return jsonify(result.data)


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "10000")),
        debug=False,
    )
