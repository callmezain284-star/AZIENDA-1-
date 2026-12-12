import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import server


class ReminderCollection:
    def __init__(self, records=None):
        self.records = list(records or [])

    async def find_one(self, query, *_args, **_kwargs):
        return next((record for record in self.records if all(
            record.get(key) == value for key, value in query.items()
        )), None)

    async def insert_one(self, record):
        self.records.append(dict(record))

    def find(self, *_args, **_kwargs):
        return ReminderCursor(self.records)

    async def delete_one(self, query):
        before = len(self.records)
        self.records[:] = [
            record for record in self.records
            if not all(record.get(key) == value for key, value in query.items())
        ]
        return SimpleNamespace(deleted_count=before - len(self.records))


class ReminderCursor:
    def __init__(self, records):
        self.records = records

    def sort(self, *_args, **_kwargs):
        return self

    async def to_list(self, _length):
        return list(self.records)


class MessageCollection:
    def __init__(self):
        self.records = []

    def find(self, *_args, **_kwargs):
        return ReminderCursor(self.records)

    async def insert_one(self, record):
        self.records.append(dict(record))


class SessionCollection:
    async def find_one(self, *_args, **_kwargs):
        return None

    async def insert_one(self, _record):
        return None

    async def update_one(self, *_args, **_kwargs):
        return None


def test_identifies_tomorrow_shipping_plans_not_questions_or_negations():
    assert server.is_temporary_shipping_reminder_request(
        "Domani si devono speidre tre ordini"
    )
    assert server.is_temporary_shipping_reminder_request(
        "Tomorrow we need to ship two orders"
    )
    assert not server.is_temporary_shipping_reminder_request(
        "Domani dobbiamo spedire ordini?"
    )
    assert not server.is_temporary_shipping_reminder_request(
        "Domani non dobbiamo spedire ordini"
    )
    assert not server.is_temporary_shipping_reminder_request(
        "Oggi dobbiamo spedire gli ordini"
    )


def test_reminder_deadline_is_tomorrow_at_1730_south_africa():
    now = datetime(2026, 12, 12, 23, 55, tzinfo=ZoneInfo("Africa/Johannesburg"))
    assert server.assistant_temporary_reminder_deadline(now) == (
        "2026-12-13",
        "2026-12-13T15:30:00+00:00",
    )


def test_creates_user_and_company_scoped_reminder(monkeypatch):
    collection = ReminderCollection()
    monkeypatch.setattr(
        server,
        "base_db",
        SimpleNamespace(assistant_temporary_reminders=collection),
    )
    monkeypatch.setattr(
        server,
        "local_now",
        lambda: datetime(2026, 12, 12, 12, 0, tzinfo=ZoneInfo("Africa/Johannesburg")),
    )

    reminder = asyncio.run(server.create_assistant_temporary_reminder(
        "Domani dobbiamo spedire tre ordini",
        "session-1",
        {"id": "owner-1", "_active_company_id": "company-1"},
        "message-1",
    ))

    assert reminder["company_id"] == "company-1"
    assert reminder["user_id"] == "owner-1"
    assert reminder["target_date"] == "2026-12-13"
    assert reminder["expires_at"] == "2026-12-13T15:30:00+00:00"
    assert reminder["message"] == "Domani dobbiamo spedire tre ordini"


def test_chat_saves_temporary_shipping_plan_without_gateway_or_order_creation(monkeypatch):
    reminders = ReminderCollection()
    messages = MessageCollection()
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(
            assistant_sessions=SessionCollection(),
            assistant_messages=messages,
        ),
    )
    monkeypatch.setattr(
        server,
        "base_db",
        SimpleNamespace(assistant_temporary_reminders=reminders),
    )
    monkeypatch.setattr(
        server,
        "local_now",
        lambda: datetime(2026, 12, 12, 12, 0, tzinfo=ZoneInfo("Africa/Johannesburg")),
    )

    async def request():
        response = await server.assistant_chat(
            server.AssistantIn(
                message="Domani dobbiamo spedire tre ordini",
                language="it",
            ),
            {"id": "owner-1", "_active_company_id": "company-1"},
        )
        return [
            chunk.decode() if isinstance(chunk, bytes) else chunk
            async for chunk in response.body_iterator
        ]

    response_chunks = asyncio.run(request())

    assert any("Promemoria salvato" in chunk for chunk in response_chunks)
    assert len(reminders.records) == 1
    assert reminders.records[0]["message"] == "Domani dobbiamo spedire tre ordini"


def test_expiry_notification_is_only_created_for_orders_due_that_day(monkeypatch):
    now = datetime(2026, 12, 13, 15, 30, tzinfo=timezone.utc)
    reminder = {
        "id": "reminder-1",
        "company_id": "company-1",
        "user_id": "owner-1",
        "target_date": "2026-12-13",
        "expires_at": now.isoformat(),
    }
    reminders = ReminderCollection([reminder])
    notifications = []

    class NotificationCollection:
        async def update_one(self, _query, update, upsert=False):
            assert upsert is True
            notifications.append(update["$setOnInsert"])

    class Orders:
        async def count_documents(self, query):
            assert query["expected_ship_date"] == "2026-12-13"
            return 2

    monkeypatch.setattr(
        server,
        "base_db",
        SimpleNamespace(
            assistant_temporary_reminders=reminders,
            notifications=NotificationCollection(),
        ),
    )
    monkeypatch.setattr(
        server,
        "tenant_database",
        lambda *_args: SimpleNamespace(orders=Orders()),
    )

    deleted = asyncio.run(server.process_expired_assistant_temporary_reminders(now))

    assert deleted == 1
    assert reminders.records == []
    assert notifications[0]["recipient_user_id"] == "owner-1"
    assert "2 ordini" in notifications[0]["message"]


def test_expired_reminder_is_silent_when_no_orders_are_due(monkeypatch):
    now = datetime(2026, 12, 13, 15, 30, tzinfo=timezone.utc)
    reminders = ReminderCollection([{
        "id": "reminder-1",
        "company_id": "company-1",
        "user_id": "owner-1",
        "target_date": "2026-12-13",
        "expires_at": now.isoformat(),
    }])

    class NotificationCollection:
        async def update_one(self, *_args, **_kwargs):
            raise AssertionError("A notification must not be sent")

    class Orders:
        async def count_documents(self, _query):
            return 0

    monkeypatch.setattr(
        server,
        "base_db",
        SimpleNamespace(
            assistant_temporary_reminders=reminders,
            notifications=NotificationCollection(),
        ),
    )
    monkeypatch.setattr(
        server,
        "tenant_database",
        lambda *_args: SimpleNamespace(orders=Orders()),
    )

    deleted = asyncio.run(server.process_expired_assistant_temporary_reminders(now))

    assert deleted == 1
    assert reminders.records == []
