import asyncio
from copy import deepcopy
from datetime import date, datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import server


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, ordering):
        for key, direction in reversed(ordering):
            self.rows.sort(key=lambda row: row.get(key, ""), reverse=direction < 0)
        return self

    def limit(self, value):
        self.rows = self.rows[:value]
        return self

    async def to_list(self, length=None):
        return deepcopy(self.rows[:length])


class ReminderCollection:
    def __init__(self, rows=None):
        self.rows = deepcopy(rows or [])

    @staticmethod
    def _matches(row, query):
        for key, expected in query.items():
            actual = row.get(key)
            if isinstance(expected, dict):
                if "$ne" in expected and actual == expected["$ne"]:
                    return False
                if "$lte" in expected and (actual is None or actual > expected["$lte"]):
                    return False
            elif actual != expected:
                return False
        return True

    async def find_one(self, query, _projection=None):
        return deepcopy(next((row for row in self.rows if self._matches(row, query)), None))

    def find(self, query, _projection=None):
        return Cursor([deepcopy(row) for row in self.rows if self._matches(row, query)])

    async def insert_one(self, document):
        if any(
            row.get("company_id") == document.get("company_id")
            and row.get("dedupe_key") == document.get("dedupe_key")
            for row in self.rows
        ):
            raise server.DuplicateKeyError("duplicate reminder")
        self.rows.append(deepcopy(document))
        return SimpleNamespace(inserted_id=document["id"])

    async def update_one(self, query, update):
        row = next((item for item in self.rows if self._matches(item, query)), None)
        if row is None:
            return SimpleNamespace(matched_count=0, modified_count=0)
        changed = False
        for key, value in update.get("$set", {}).items():
            changed = changed or row.get(key) != value
            row[key] = value
        for key, value in update.get("$addToSet", {}).items():
            row.setdefault(key, [])
            if value not in row[key]:
                row[key].append(value)
                changed = True
        return SimpleNamespace(matched_count=1, modified_count=int(changed))


def use_reminder_collection(monkeypatch, rows=None):
    collection = ReminderCollection(rows)
    monkeypatch.setattr(server, "base_db", SimpleNamespace(
        manus_reminders=collection,
        orders=ReminderCollection(),
    ))
    return collection


def test_manus_authentication_statuses_and_permissions(monkeypatch):
    client = TestClient(server.app)
    headers = {"Content-Type": "application/json"}
    monkeypatch.delenv("MANUS_ERP_API_KEY", raising=False)
    assert client.get("/api/integrations/manus/auth/me", headers=headers).status_code == 503

    monkeypatch.setenv("MANUS_ERP_API_KEY", "integration-test-key")
    missing_key = client.get("/api/integrations/manus/auth/me", headers=headers)
    assert missing_key.status_code == 401
    invalid = client.get(
        "/api/integrations/manus/auth/me",
        headers={**headers, "Authorization": "Bearer wrong-key"},
    )
    assert invalid.status_code == 401
    valid = client.get(
        "/api/integrations/manus/auth/me",
        headers={**headers, "Authorization": "Bearer integration-test-key"},
    )
    assert valid.status_code == 200
    assert valid.json() == {
        "authenticated": True,
        "identity_type": "integration",
        "name": "Manus ERP integration",
        "company_id": "super-iq-foam",
        "role": "integration",
        "permissions": ["reminders:read", "reminders:create", "reminders:complete"],
    }
    assert "integration-test-key" not in valid.text
    integration_routes = [
        route.path for route in server.app.routes
        if route.path.startswith("/api/integrations/manus")
    ]
    assert not any("orders" in path for path in integration_routes)


def test_manus_integration_requires_json_content_type(monkeypatch):
    monkeypatch.setenv("MANUS_ERP_API_KEY", "integration-test-key")
    response = TestClient(server.app).get(
        "/api/integrations/manus/auth/me",
        headers={"Authorization": "Bearer integration-test-key"},
    )
    assert response.status_code == 415


def test_manus_date_validation_returns_422(monkeypatch):
    monkeypatch.setenv("MANUS_ERP_API_KEY", "integration-test-key")
    response = TestClient(server.app).post(
        "/api/integrations/manus/reminders",
        headers={
            "Authorization": "Bearer integration-test-key",
            "Content-Type": "application/json",
        },
        json={"message": "Follow up", "target_date": "2026-02-30"},
    )
    assert response.status_code == 422


def test_manus_reminder_create_defaults_to_tomorrow_and_deduplicates(monkeypatch):
    collection = use_reminder_collection(monkeypatch)
    monkeypatch.setattr(server, "local_today", lambda: date(2026, 12, 14))
    body = server.ManusReminderCreateIn(message="  Call the supplier  ")

    first = asyncio.run(server.create_manus_reminder(body, "request-1"))
    repeated = asyncio.run(server.create_manus_reminder(body, "request-1"))

    assert first == repeated
    assert first == {
        "id": first["id"],
        "company_id": "super-iq-foam",
        "message": "Call the supplier",
        "target_date": "2026-12-15",
        "status": "active",
        "source": "manus",
    }
    assert len(collection.rows) == 1
    assert collection.rows[0]["shown_to"] == []


def test_manus_reminder_http_lifecycle_requires_idempotency_key(monkeypatch):
    collection = use_reminder_collection(monkeypatch)
    monkeypatch.setenv("MANUS_ERP_API_KEY", "integration-test-key")
    monkeypatch.setattr(server, "local_today", lambda: date(2026, 12, 14))
    client = TestClient(server.app)
    headers = {
        "Authorization": "Bearer integration-test-key",
        "Content-Type": "application/json",
    }

    missing_key = client.post(
        "/api/integrations/manus/reminders",
        headers=headers,
        json={"message": "Call the customer", "target_date": "2026-12-14"},
    )
    assert missing_key.status_code == 422

    create_headers = {**headers, "Idempotency-Key": "reminder-request-1"}
    created = client.post(
        "/api/integrations/manus/reminders",
        headers=create_headers,
        json={"message": "Call the customer", "target_date": "2026-12-14"},
    )
    retried = client.post(
        "/api/integrations/manus/reminders",
        headers=create_headers,
        json={"message": "Call the customer", "target_date": "2026-12-14"},
    )
    conflict = client.post(
        "/api/integrations/manus/reminders",
        headers=create_headers,
        json={"message": "Different reminder", "target_date": "2026-12-14"},
    )
    assert created.status_code == 200
    assert created.json()["id"] == retried.json()["id"]
    assert conflict.status_code == 409
    assert created.json()["company_id"] == "super-iq-foam"
    assert created.json()["status"] == "active"
    assert created.json()["source"] == "manus"
    assert len(collection.rows) == 1

    active = client.get(
        "/api/integrations/manus/reminders?status=active",
        headers=headers,
    )
    due = client.get(
        "/api/integrations/manus/reminders?due_only=true",
        headers=headers,
    )
    fetched = client.get(
        f"/api/integrations/manus/reminders/{created.json()['id']}",
        headers=headers,
    )
    assert created.json()["id"] in {item["id"] for item in active.json()["items"]}
    assert created.json()["id"] in {item["id"] for item in due.json()["items"]}
    assert fetched.status_code == 200

    completed = client.post(
        f"/api/integrations/manus/reminders/{created.json()['id']}/complete",
        headers=headers,
    )
    missing = client.post(
        "/api/integrations/manus/reminders/not-found/complete",
        headers=headers,
    )
    assert completed.status_code == 200
    assert completed.json()["reminder"]["status"] == "completed"
    assert missing.status_code == 404
    assert collection.rows[0]["status"] == "completed"
    assert server.base_db.orders.rows == []


def test_erp_ai_reminder_is_saved_for_manus_only_after_confirmation(monkeypatch):
    collection = use_reminder_collection(monkeypatch)
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.delenv("MANUS_ERP_API_KEY", raising=False)
    monkeypatch.setattr(server, "local_today", lambda: date(2026, 12, 14))
    owner = {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"}
    monkeypatch.setitem(server.app.dependency_overrides, server.get_current_user, lambda: owner)

    async def extract_reminder(messages):
        assert messages[0]["role"] == "system"
        assert "Africa/Johannesburg" in messages[0]["content"]
        yield {
            "type": "delta",
            "content": '{"message":"Richiamare Mario Rossi","target_date":"2026-12-15"}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", extract_reminder)
    client = TestClient(server.app)

    draft_response = client.post(
        "/api/assistant/reminder-draft",
        json={"message": "Crea un promemoria per richiamare Mario Rossi il 15 dicembre 2026"},
    )
    assert draft_response.status_code == 200
    draft = draft_response.json()
    assert draft["draft"] == {
        "message": "Richiamare Mario Rossi",
        "target_date": "2026-12-15",
    }
    assert collection.rows == []

    create_headers = {"Idempotency-Key": draft["draft_id"]}
    created = client.post(
        "/api/assistant/reminders",
        headers=create_headers,
        json=draft["draft"],
    )
    retried = client.post(
        "/api/assistant/reminders",
        headers=create_headers,
        json=draft["draft"],
    )
    assert created.status_code == 200
    assert created.json()["id"] == retried.json()["id"]
    assert created.json()["company_id"] == "super-iq-foam"
    assert created.json()["source"] == "erp"
    assert len(collection.rows) == 1
    assert server.base_db.orders.rows == []

    monkeypatch.setenv("MANUS_ERP_API_KEY", "integration-test-key")
    visible_to_manus = client.get(
        "/api/integrations/manus/reminders?status=all",
        headers={
            "Authorization": "Bearer integration-test-key",
            "Content-Type": "application/json",
        },
    )
    assert visible_to_manus.status_code == 200
    assert visible_to_manus.json()["items"] == [created.json()]


def test_erp_ai_reminder_draft_defaults_to_tomorrow_and_rejects_invalid_date(monkeypatch):
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(server, "local_today", lambda: date(2026, 12, 14))
    owner = {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"}
    model_output = '{"message":"Richiamare Mario Rossi","target_date":null}'

    async def extract_reminder(_messages):
        yield {"type": "delta", "content": model_output}

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", extract_reminder)
    draft = asyncio.run(server.assistant_reminder_draft(
        server.AssistantIn(message="Richiamare Mario Rossi"),
        owner,
    ))
    assert draft["draft"]["target_date"] == "2026-12-15"

    async def extract_invalid_date(_messages):
        yield {
            "type": "delta",
            "content": '{"message":"Richiamare Mario Rossi","target_date":"2026-02-30"}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", extract_invalid_date)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.assistant_reminder_draft(
            server.AssistantIn(message="Richiamare Mario Rossi il 30 febbraio"),
            owner,
        ))
    assert error.value.status_code == 422


def test_manus_reminder_idempotency_key_rejects_reuse_with_different_payload(monkeypatch):
    use_reminder_collection(monkeypatch)
    first = server.ManusReminderCreateIn(message="Call the supplier", target_date="2026-12-15")
    second = server.ManusReminderCreateIn(message="Email the supplier", target_date="2026-12-15")
    asyncio.run(server.create_manus_reminder(first, "request-1"))

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.create_manus_reminder(second, "request-1"))

    assert error.value.status_code == 409


def test_manus_reminder_list_filters_due_status_and_company(monkeypatch):
    use_reminder_collection(monkeypatch, [
        {
            "id": "due-active",
            "company_id": "super-iq-foam",
            "message": "Due reminder",
            "target_date": "2026-12-13",
            "status": "active",
            "created_at": "2026-12-01",
        },
        {
            "id": "future-active",
            "company_id": "super-iq-foam",
            "message": "Future reminder",
            "target_date": "2026-12-16",
            "status": "active",
            "created_at": "2026-12-01",
        },
        {
            "id": "due-completed",
            "company_id": "super-iq-foam",
            "message": "Completed reminder",
            "target_date": "2026-12-13",
            "status": "completed",
            "created_at": "2026-12-01",
        },
        {
            "id": "other-company",
            "company_id": "another-company",
            "message": "Private reminder",
            "target_date": "2026-12-13",
            "status": "active",
            "created_at": "2026-12-01",
        },
    ])
    monkeypatch.setattr(server, "local_today", lambda: date(2026, 12, 14))

    due = asyncio.run(server.list_manus_reminders(status="active", due_only=True, limit=50))
    completed = asyncio.run(server.list_manus_reminders(status="completed", limit=50))
    all_statuses = asyncio.run(server.list_manus_reminders(status="all", limit=50))

    assert [item["id"] for item in due["items"]] == ["due-active"]
    assert [item["id"] for item in completed["items"]] == ["due-completed"]
    assert "other-company" not in {item["id"] for item in all_statuses["items"]}


def test_manus_reminder_read_and_complete_are_company_scoped_and_idempotent(monkeypatch):
    collection = use_reminder_collection(monkeypatch, [{
        "id": "owned-reminder",
        "company_id": "super-iq-foam",
        "message": "Follow up",
        "target_date": "2026-12-14",
        "status": "active",
        "created_at": "2026-12-14",
    }, {
        "id": "foreign-reminder",
        "company_id": "another-company",
        "message": "Private",
        "target_date": "2026-12-14",
        "status": "active",
        "created_at": "2026-12-14",
    }])

    assert asyncio.run(server.get_manus_reminder("owned-reminder"))["message"] == "Follow up"
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.get_manus_reminder("foreign-reminder"))
    assert error.value.status_code == 404

    first = asyncio.run(server.complete_manus_reminder("owned-reminder"))
    second = asyncio.run(server.complete_manus_reminder("owned-reminder"))
    assert first["ok"] is True
    assert first["reminder"]["status"] == "completed"
    assert second == first
    assert server.base_db.orders.rows == []


@pytest.mark.parametrize("user", [
    {"id": "global-owner", "role": "owner", "is_primary_owner": True, "_active_company_id": "superiqfoam"},
    {"id": "company-owner", "role": "user", "_active_role": "owner", "_active_company_id": "superiqfoam"},
])
def test_owner_and_global_owner_can_view_reminders(user):
    assert server.require_reminder_owner(user) is user


@pytest.mark.parametrize("user", [
    {"id": "admin", "role": "admin", "_active_company_id": "superiqfoam"},
    {"id": "user", "role": "user", "_active_company_id": "superiqfoam"},
    {"id": "other-company-owner", "role": "owner", "_active_company_id": "iqfoam-manufactoring"},
])
def test_admin_user_and_other_company_owner_cannot_view_reminders(user):
    with pytest.raises(HTTPException) as error:
        server.require_reminder_owner(user)
    assert error.value.status_code == 403


@pytest.mark.parametrize(("user", "expected_status"), [
    ({"id": "global-owner", "role": "owner", "_active_company_id": "superiqfoam"}, 200),
    ({"id": "company-owner", "role": "user", "_active_role": "owner", "_active_company_id": "superiqfoam"}, 200),
    ({"id": "admin", "role": "admin", "_active_company_id": "superiqfoam"}, 403),
    ({"id": "user", "role": "user", "_active_company_id": "superiqfoam"}, 403),
])
def test_today_reminder_route_enforces_owner_roles(monkeypatch, user, expected_status):
    use_reminder_collection(monkeypatch)
    monkeypatch.setitem(server.app.dependency_overrides, server.get_current_user, lambda: user)

    response = TestClient(server.app).get("/api/reminders/today")

    assert response.status_code == expected_status


def test_owner_reminder_is_shown_once_and_can_be_reopened_manually(monkeypatch):
    collection = use_reminder_collection(monkeypatch, [{
        "id": "today-reminder",
        "company_id": "super-iq-foam",
        "message": "Call the customer",
        "target_date": "2026-12-14",
        "status": "active",
        "created_at": "2026-12-14",
        "shown_to": [],
    }])
    fixed_now = datetime.fromisoformat("2026-12-14T09:00:00+02:00")
    monkeypatch.setattr(server, "local_now", lambda: fixed_now)
    owner = {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"}

    first = asyncio.run(server.get_today_reminders(user=owner))
    repeated = asyncio.run(server.get_today_reminders(user=owner))
    reopened = asyncio.run(server.get_today_reminders(manual=True, user=owner))

    assert [item["id"] for item in first["items"]] == ["today-reminder"]
    assert repeated["items"] == []
    assert [item["id"] for item in reopened["items"]] == ["today-reminder"]
    assert collection.rows[0]["shown_to"] == ["owner-1:2026-12-14"]


def test_manual_reminder_section_lists_active_reminders_for_any_date(monkeypatch):
    use_reminder_collection(monkeypatch, [
        {
            "id": "future-reminder",
            "company_id": "super-iq-foam",
            "message": "Future reminder",
            "target_date": "2026-12-15",
            "status": "active",
            "created_at": "2026-12-14",
            "shown_to": [],
        },
        {
            "id": "overdue-reminder",
            "company_id": "super-iq-foam",
            "message": "Overdue reminder",
            "target_date": "2026-12-13",
            "status": "active",
            "created_at": "2026-12-13",
            "shown_to": [],
        },
        {
            "id": "completed-reminder",
            "company_id": "super-iq-foam",
            "message": "Completed reminder",
            "target_date": "2026-12-14",
            "status": "completed",
            "created_at": "2026-12-14",
            "shown_to": [],
        },
    ])
    monkeypatch.setattr(
        server,
        "local_now",
        lambda: datetime.fromisoformat("2026-12-14T09:00:00+02:00"),
    )
    owner = {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"}

    manual = asyncio.run(server.get_today_reminders(manual=True, user=owner))
    automatic = asyncio.run(server.get_today_reminders(user=owner))

    assert [item["id"] for item in manual["items"]] == ["overdue-reminder", "future-reminder"]
    assert automatic["items"] == []


@pytest.mark.parametrize(("clock", "expected"), [
    ("08:19:59", False),
    ("08:20:00", True),
    ("17:30:00", True),
    ("17:30:01", False),
])
def test_reminder_operating_window(clock, expected):
    now = datetime.fromisoformat(f"2026-12-14T{clock}+02:00")
    assert server.reminder_display_window_open(now) is expected


def test_reminders_are_not_shown_outside_window(monkeypatch):
    use_reminder_collection(monkeypatch, [{
        "id": "today-reminder",
        "company_id": "super-iq-foam",
        "message": "Call the customer",
        "target_date": "2026-12-14",
        "status": "active",
        "created_at": "2026-12-14",
        "shown_to": [],
    }])
    monkeypatch.setattr(server, "local_now", lambda: datetime.fromisoformat("2026-12-14T18:00:00+02:00"))
    owner = {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"}

    result = asyncio.run(server.get_today_reminders(user=owner))

    assert result == {"items": [], "window_open": False}
