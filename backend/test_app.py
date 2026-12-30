"""API workflow tests with a small in-memory Supabase boundary double."""

import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

os.environ.setdefault("SUPABASE_URL", "https://unit-test.supabase.co")
os.environ.setdefault("SUPABASE_PUBLISHABLE_KEY", "unit-test-key")

from postgrest import APIError

import app as backend_app


ATTENDEE_ID = "11111111-1111-4111-8111-111111111111"
ORGANIZER_ID = "22222222-2222-4222-8222-222222222222"
EVENT_ID = "33333333-3333-4333-8333-333333333333"


class Query:
    def __init__(self, db, table):
        self.db = db
        self.table_name = table
        self.filters = {}
        self.inserted = None
        self.count_requested = False

    def select(self, *_args, count=None, **_kwargs):
        self.count_requested = count is not None
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, _value):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def insert(self, value):
        self.inserted = value
        return self

    def execute(self):
        if self.table_name == "users":
            rows = [row for row in self.db.users if all(row.get(k) == v for k, v in self.filters.items())]
            return SimpleNamespace(data=rows)
        if self.table_name == "events":
            if self.inserted is not None:
                row = {"id": EVENT_ID, **self.inserted}
                self.db.events.append(dict(row))
                return SimpleNamespace(data=[dict(row)])
            rows = [row for row in self.db.events if all(row.get(k) == v for k, v in self.filters.items())]
            return SimpleNamespace(data=rows)
        if self.table_name == "registrations":
            rows = [row for row in self.db.registrations if all(row.get(k) == v for k, v in self.filters.items())]
            return SimpleNamespace(data=[] if self.count_requested else rows, count=len(rows))
        raise AssertionError(f"Unexpected table: {self.table_name}")


class RpcCall:
    def __init__(self, db, name, params):
        self.db = db
        self.name = name
        self.params = params

    def execute(self):
        self.db.rpc_calls.append((self.name, self.params))
        error = self.db.rpc_errors.get(self.name)
        if error:
            raise error
        return SimpleNamespace(data=self.db.rpc_results.get(self.name, {"ok": True}))


class FakeSupabase:
    def __init__(self):
        self.users = [
            {"id": ATTENDEE_ID, "email": "student@example.edu", "role": "attendee"},
            {"id": ORGANIZER_ID, "email": "organizer@example.edu", "role": "organizer"},
        ]
        self.events = [{
            "id": EVENT_ID,
            "organizer_id": ORGANIZER_ID,
            "title": "Campus Robotics Night",
            "capacity": 2,
            "status": "open",
        }]
        self.registrations = []
        self.rpc_calls = []
        self.rpc_results = {}
        self.rpc_errors = {}

    def table(self, name):
        return Query(self, name)

    def rpc(self, name, params):
        return RpcCall(self, name, params)


class ApiWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeSupabase()
        self.patch = patch.object(backend_app, "supabase", self.db)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.client = backend_app.app.test_client()

    def test_user_switcher_reads_existing_roles(self):
        response = self.client.get("/api/users?role=student")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["id"] for row in response.json], [ATTENDEE_ID])

    def test_create_event_uses_existing_event_fields(self):
        response = self.client.post("/api/events", json={
            "organizer_id": ORGANIZER_ID,
            "title": "Database-backed event",
            "capacity": 12,
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["organizer_id"], ORGANIZER_ID)
        self.assertEqual(response.json["registered_count"], 0)
        self.assertEqual(set(self.db.events[-1]), {"id", "organizer_id", "title", "capacity", "status"})

    def test_registration_uses_atomic_rpc(self):
        self.db.rpc_results["register_for_campus_event"] = {
            "id": "44444444-4444-4444-8444-444444444444",
            "event_id": EVENT_ID,
            "user_id": ATTENDEE_ID,
        }
        response = self.client.post("/api/registrations", json={"user_id": ATTENDEE_ID, "event_id": EVENT_ID})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.db.rpc_calls, [(
            "register_for_campus_event", {"p_user_id": ATTENDEE_ID, "p_event_id": EVENT_ID}
        )])

    def test_duplicate_full_and_closed_registration_errors_are_conflicts(self):
        for message in ("duplicate_registration", "event_full", "event_closed"):
            self.db.rpc_errors["register_for_campus_event"] = APIError({"code": "P0001", "message": message})
            response = self.client.post("/api/registrations", json={"user_id": ATTENDEE_ID, "event_id": EVENT_ID})
            self.assertEqual(response.status_code, 409)

    def test_deregistration_calls_atomic_rpc(self):
        response = self.client.delete(f"/api/registrations/{EVENT_ID}?user_id={ATTENDEE_ID}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.db.rpc_calls[0][0], "deregister_from_campus_event")

    def test_event_update_delete_and_capacity_conflict(self):
        response = self.client.patch(f"/api/events/{EVENT_ID}", json={
            "organizer_id": ORGANIZER_ID,
            "title": "Updated event",
            "capacity": 3,
            "status": "closed",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.db.rpc_calls[0][0], "update_campus_event")

        self.db.rpc_errors["update_campus_event"] = APIError({"code": "P0001", "message": "capacity_below_registrations"})
        conflict = self.client.patch(f"/api/events/{EVENT_ID}", json={
            "organizer_id": ORGANIZER_ID,
            "title": "Updated event",
            "capacity": 1,
            "status": "open",
        })
        self.assertEqual(conflict.status_code, 409)

        deleted = self.client.delete(f"/api/events/{EVENT_ID}?organizer_id={ORGANIZER_ID}")
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(self.db.rpc_calls[-1][0], "delete_campus_event")


if __name__ == "__main__":
    unittest.main()
