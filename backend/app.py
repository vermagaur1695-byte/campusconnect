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
    response.headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS"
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


def rpc_error_response(error):
    """Turn the workflow errors raised by the SQL migration into HTTP errors."""
    message = str(getattr(error, "message", error)).lower()
    if "event_not_found" in message or "registration_not_found" in message:
        return jsonify({"error": "Event or registration not found"}), 404
    if "not_event_organizer" in message or "user_not_found" in message:
        return jsonify({"error": "This user cannot manage the event"}), 403
    if "user_not_attendee" in message:
        return jsonify({"error": "Only an attendee can manage a student registration"}), 403
    if "duplicate_registration" in message:
        return jsonify({"error": "You are already registered for this event"}), 409
    if "event_full" in message:
        return jsonify({"error": "This event is full"}), 409
    if "event_closed" in message:
        return jsonify({"error": "Registration for this event is closed"}), 409
    if "capacity_below_registrations" in message:
        return jsonify({"error": "Capacity cannot be lower than current registrations"}), 409
    if "invalid_event_input" in message:
        return jsonify({"error": "Event title, capacity, or status is invalid"}), 400
    if "function" in message and ("does not exist" in message or "could not find" in message):
        return jsonify({
            "error": "The Supabase event workflow migration has not been applied yet"
        }), 503
    return jsonify({"error": "Database request failed", "details": getattr(error, "message", str(error))}), 500


def rpc_result(name, params):
    result = supabase.rpc(name, params).execute()
    data = result.data
    if isinstance(data, list) and len(data) == 1:
        return data[0]
    return data


def valid_user(user_id, required_role=None):
    user_id = valid_uuid(user_id)
    if not user_id:
        return None
    query = supabase.table("users").select("id, email, role").eq("id", user_id).limit(1)
    result = query.execute()
    if not result.data:
        return None
    user = result.data[0]
    if required_role and user.get("role") != required_role:
        return None
    return user


def event_payload(payload):
    if not isinstance(payload, dict):
        return None, "Request body must be a JSON object"
    title = payload.get("title")
    capacity = payload.get("capacity")
    if not isinstance(title, str) or not title.strip():
        return None, "Event title is required"
    try:
        capacity = int(capacity)
    except (ValueError, TypeError):
        return None, "Capacity must be a positive whole number"
    if capacity < 1:
        return None, "Capacity must be a positive whole number"
    status = payload.get("status", "open")
    if status not in ("open", "closed"):
        return None, "Status must be open or closed"
    return {"title": title.strip(), "capacity": capacity, "status": status}, None


def event_registration_count(event_id):
    result = (
        supabase.table("registrations").select("id", count="exact", head=True)
        .eq("event_id", event_id).execute()
    )
    return result.count or 0


def add_registration_counts(events):
    return [dict(event, registered_count=event_registration_count(event["id"])) for event in events]


@app.get("/")
def index():
    return jsonify({"message": "Campus events API", "endpoints": [
        "GET /api/users",
        "GET /api/events",
        "GET /api/events/<id>",
        "POST /api/events",
        "PATCH /api/events/<id>",
        "DELETE /api/events/<id>?organizer_id=<uuid>",
        "POST /api/registrations",
        "DELETE /api/registrations/<event_id>?user_id=<uuid>",
        "GET /api/me/registrations?user_id=<uuid>",
        "GET /api/events/<id>/registrations",
    ]})


@app.get("/api/events")
def list_events():
    query = supabase.table("events").select("*")
    organizer_id = request.args.get("organizer_id")
    if organizer_id:
        organizer_id = valid_uuid(organizer_id)
        if not organizer_id:
            return jsonify({"error": "organizer_id must be a valid UUID"}), 400
        query = query.eq("organizer_id", organizer_id)
    result = query.execute()
    return jsonify(add_registration_counts(result.data))


@app.get("/api/users")
def list_users():
    query = supabase.table("users").select("id, email, role").order("email")
    role = request.args.get("role")
    if role in ("student", "attendee"):
        query = query.eq("role", "attendee")
    elif role:
        query = query.eq("role", role)
    result = query.execute()
    return jsonify(result.data)


@app.post("/api/events")
def create_event():
    body = request.get_json(silent=True)
    payload, error = event_payload(body)
    if error:
        return jsonify({"error": error}), 400
    organizer = valid_user(body.get("organizer_id"), "organizer")
    if not organizer:
        return jsonify({"error": "A valid organizer_id is required"}), 400
    inserted = supabase.table("events").insert({
        **payload,
        "organizer_id": organizer["id"],
    }).execute()
    event = inserted.data[0]
    event["registered_count"] = 0
    return jsonify(event), 201


@app.patch("/api/events/<event_id>")
def update_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "event id must be a valid UUID"}), 400
    body = request.get_json(silent=True)
    payload, error = event_payload(body)
    if error:
        return jsonify({"error": error}), 400
    organizer_id = valid_uuid(body.get("organizer_id")) if isinstance(body, dict) else None
    if not organizer_id:
        return jsonify({"error": "A valid organizer_id is required"}), 400
    try:
        event = rpc_result("update_campus_event", {
            "p_event_id": event_id,
            "p_organizer_id": organizer_id,
            "p_title": payload["title"],
            "p_capacity": payload["capacity"],
            "p_status": payload["status"],
        })
        event["registered_count"] = event_registration_count(event_id)
        return jsonify(event)
    except APIError as error:
        return rpc_error_response(error)


@app.delete("/api/events/<event_id>")
def delete_event(event_id):
    event_id = valid_uuid(event_id)
    organizer_id = valid_uuid(request.args.get("organizer_id"))
    if not event_id or not organizer_id:
        return jsonify({"error": "Valid event_id and organizer_id are required"}), 400
    try:
        rpc_result("delete_campus_event", {
            "p_event_id": event_id,
            "p_organizer_id": organizer_id,
        })
        return "", 204
    except APIError as error:
        return rpc_error_response(error)


@app.get("/api/events/<event_id>")
def get_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "event id must be a valid UUID"}), 400

    result = supabase.table("events").select("*").eq("id", event_id).limit(1).execute()
    if not result.data:
        return jsonify({"error": "Event not found"}), 404
    event = result.data[0]
    event["registered_count"] = event_registration_count(event_id)
    return jsonify(event)


@app.post("/api/registrations")
def create_registration():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400

    user_id = valid_uuid(payload.get("user_id"))
    event_id = valid_uuid(payload.get("event_id"))
    if not user_id or not event_id:
        return jsonify({"error": "user_id and event_id must be valid UUIDs"}), 400

    try:
        registration = rpc_result("register_for_campus_event", {
            "p_user_id": user_id,
            "p_event_id": event_id,
        })
        return jsonify(registration), 201
    except APIError as error:
        return rpc_error_response(error)


@app.delete("/api/registrations/<event_id>")
def delete_registration(event_id):
    event_id = valid_uuid(event_id)
    user_id = valid_uuid(request.args.get("user_id"))
    if not event_id or not user_id:
        return jsonify({"error": "Valid event_id and user_id are required"}), 400
    try:
        registration = rpc_result("deregister_from_campus_event", {
            "p_user_id": user_id,
            "p_event_id": event_id,
        })
        return jsonify(registration)
    except APIError as error:
        return rpc_error_response(error)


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
            "id, user_id, event_id, created_at, users(id, email, role)"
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
