import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import server


def test_global_owner_can_create_expense_without_supervisor_password(monkeypatch):
    created = []

    async def insert(collection, document):
        record = {**document, "id": "expense-1"}
        created.append(record)
        return record

    async def no_audit(*args, **kwargs):
        return None

    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "log_audit", no_audit)
    global_owner = {
        "id": "global-owner",
        "email": "owner@example.test",
        "role": "owner",
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }

    expense = asyncio.run(server.add_expense(
        server.ExpenseIn(
            description="Test expense",
            amount=125,
            category="Diesel",
            vehicle_id="truck-1",
            destination_city=" Harding ",
        ),
        global_owner,
    ))
    assert expense["supervisor_approved_by"] == "global-owner"
    assert expense["amount"] == 125
    assert expense["destination_city"] == "Harding"
    assert created == [expense]


def test_supervisor_exempt_authorizations_keep_required_audit_identity():
    global_owner = {
        "id": "global-owner",
        "email": "owner@example.test",
        "role": "owner",
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }

    async def verify():
        authorizations = await asyncio.gather(
            server.consume_invoice_action_authorization(
                None, "invoice-1", "void", global_owner,
            ),
            server.consume_expense_authorization(
                None, "expense-1", "void", global_owner,
            ),
            server.consume_monthly_purchase_authorization(
                None, "purchase-1", "edit", global_owner,
            ),
            server.consume_fleet_expense_authorization(
                None, "vehicle_record", "create", global_owner,
            ),
        )
        assert all(item["supervisor_id"] == global_owner["id"] for item in authorizations)

    asyncio.run(verify())


@pytest.mark.parametrize("category", [
    "Bilal", "Yassine", "Bilal and Yassine", "Personal Car", "Home",
])
def test_superiqfoam_personal_expense_categories(category):
    expense = server.ExpenseIn(description="Personal expense", amount=100, category=category)
    server._check_expense(expense, {"_active_company_id": server.DEFAULT_COMPANY_ID})


@pytest.mark.parametrize("category", [
    "Bilal", "Yassine", "Bilal and Yassine", "Personal Car", "Home",
])
def test_personal_expense_categories_are_not_available_outside_superiqfoam(category):
    expense = server.ExpenseIn(
        description="Personal expense",
        amount=100,
        category=category,
    )
    with pytest.raises(HTTPException) as error:
        server._check_expense(expense, {"_active_company_id": "iqfoam-manufactoring"})
    assert error.value.status_code == 400


def test_superiqfoam_diesel_destination_requires_a_vehicle():
    expense = server.ExpenseIn(
        description="Diesel",
        amount=1000,
        category="Diesel",
        vehicle_id="truck-1",
        destination_city="Harding",
    )
    server._check_expense(expense, {"_active_company_id": server.DEFAULT_COMPANY_ID})


@pytest.mark.parametrize("changes", [
    {"category": "General", "vehicle_id": "truck-1"},
    {"category": "Diesel", "vehicle_id": ""},
])
def test_diesel_destination_requires_diesel_and_vehicle(changes):
    expense = server.ExpenseIn(
        description="Diesel",
        amount=1000,
        destination_city="Harding",
        **changes,
    )
    with pytest.raises(HTTPException) as error:
        server._check_expense(expense, {"_active_company_id": server.DEFAULT_COMPANY_ID})
    assert error.value.status_code == 400


def test_diesel_destination_is_not_available_outside_superiqfoam():
    expense = server.ExpenseIn(
        description="Diesel",
        amount=1000,
        category="Diesel",
        vehicle_id="truck-1",
        destination_city="Harding",
    )
    with pytest.raises(HTTPException) as error:
        server._check_expense(expense, {"_active_company_id": "iqfoam-manufactoring"})
    assert error.value.status_code == 400


def test_expense_model_no_longer_accepts_expense_for_field():
    expense = server.ExpenseIn(
        description="Personal expense",
        amount=100,
        expense_for="Bilal",
    )
    assert "expense_for" not in expense.model_dump()


def test_assistant_expense_uses_today_and_cash_when_confirmed(monkeypatch):
    class AssistantActions:
        record = None

        async def insert_one(self, document):
            self.record = dict(document)

        async def find_one_and_update(self, query, update, **kwargs):
            if not self.record or self.record["id"] != query["id"]:
                return None
            return {**self.record, **update["$set"]}

        async def update_one(self, query, update):
            self.record.update(update["$set"])
            return SimpleNamespace(matched_count=1)

    actions = AssistantActions()
    monkeypatch.setattr(server, "db", SimpleNamespace(assistant_actions=actions))
    monkeypatch.setattr(server, "today_str", lambda: "2026-12-11")
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.test")
    recorded = []

    async def add_expense(body, user):
        recorded.append((body, user))
        return {"id": "expense-1", "description": body.description, "amount": body.amount}

    async def no_audit(*args, **kwargs):
        return None

    monkeypatch.setattr(server, "add_expense", add_expense)
    monkeypatch.setattr(server, "log_audit", no_audit)
    user = {
        "id": "global-owner",
        "email": "owner@example.test",
        "role": "owner",
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }

    async def execute():
        proposal = await server.propose_assistant_action(
            "create_expense",
            {"description": "Build mart", "amount": 500},
            "session-1",
            user,
        )
        result = await server.assistant_confirm_action(proposal["action_id"], user)
        return proposal, result

    proposal, result = asyncio.run(execute())

    assert actions.record["payload"]["date"] == "2026-12-11"
    assert actions.record["payload"]["payment_method"] == "Cash"
    assert actions.record["payload"]["category"] == "General"
    assert recorded[0][0].description == "Build mart"
    assert recorded[0][0].date == "2026-12-11"
    assert recorded[0][0].payment_method == "Cash"
    assert recorded[0][1] == user
    assert result["result"]["id"] == "expense-1"
