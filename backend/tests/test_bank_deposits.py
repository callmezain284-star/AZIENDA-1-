import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import server


class DepositCollection:
    def __init__(self):
        self.rows = []

    async def find_one(self, query, _projection=None):
        return next(
            (row.copy() for row in self.rows if row.get("idempotency_key") == query["idempotency_key"]),
            None,
        )


class VoidableDepositCollection:
    def __init__(self, row):
        self.row = row

    async def find_one(self, query, _projection=None):
        return self.row.copy() if self.row and self.row.get("id") == query["id"] else None

    async def find_one_and_update(self, query, update, **_kwargs):
        if not self.row or self.row.get("id") != query["id"] or self.row.get("voided"):
            return None
        self.row.update(update["$set"])
        return self.row.copy()


def global_owner(company_id=server.DEFAULT_COMPANY_ID):
    return {
        "id": "owner-1",
        "email": "owner@example.test",
        "role": "owner",
        "_active_company_id": company_id,
    }


def test_bank_deposit_is_idempotent_and_not_saved_as_payment_or_expense(monkeypatch):
    deposits = DepositCollection()
    inserted = []
    audits = []

    async def insert(collection, data):
        assert collection == "bank_deposits"
        record = {**data, "id": "deposit-1", "created_at": "2026-12-14T08:00:00+02:00"}
        deposits.rows.append(record)
        inserted.append(record)
        return record

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    monkeypatch.setattr(server, "db", SimpleNamespace(bank_deposits=deposits))
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "log_audit", log_audit)
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    body = server.BankDepositIn(
        amount=1250,
        date="2026-12-14",
        bank_name="  First National Bank  ",
        reference=" DEP-123 ",
        notes="  Cash deposit  ",
        idempotency_key="deposit-request-1",
    )

    first = asyncio.run(server.create_bank_deposit(body, global_owner()))
    retry = asyncio.run(server.create_bank_deposit(body, global_owner()))

    assert first == retry
    assert first == {
        "id": "deposit-1",
        "date": "2026-12-14",
        "amount": 1250,
        "bank_name": "First National Bank",
        "reference": "DEP-123",
        "notes": "Cash deposit",
        "type": "cash_to_bank",
        "created_at": "2026-12-14T08:00:00+02:00",
    }
    assert len(inserted) == 1
    assert len(audits) == 1
    assert audits[0][0][0:3] == ("bank_deposit", "deposit-1", "created")
    assert "payment" not in inserted[0]
    assert "expense" not in inserted[0]


def test_bank_deposit_rejects_reusing_idempotency_key_with_different_data(monkeypatch):
    deposits = DepositCollection()
    stored = {
        "id": "deposit-1",
        "date": "2026-12-14",
        "amount": 100,
        "bank_name": "First National Bank",
        "reference": "",
        "notes": "",
        "idempotency_key": "deposit-request-1",
        "request_fingerprint": server.bank_deposit_request_fingerprint(
            server.BankDepositIn(
                amount=100,
                date="2026-12-14",
                bank_name="First National Bank",
                idempotency_key="deposit-request-1",
            ),
        ),
    }
    deposits.rows.append(stored)
    monkeypatch.setattr(server, "db", SimpleNamespace(bank_deposits=deposits))
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.create_bank_deposit(
            server.BankDepositIn(
                amount=200,
                date="2026-12-14",
                bank_name="First National Bank",
                idempotency_key="deposit-request-1",
            ),
            global_owner(),
        ))

    assert error.value.status_code == 409


def test_only_global_owner_can_record_bank_deposits(monkeypatch):
    def deny(_user):
        raise HTTPException(403, "Global Owner access required")

    monkeypatch.setattr(server, "require_global_owner", deny)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.create_bank_deposit(
            server.BankDepositIn(
                amount=100,
                date="2026-12-14",
                bank_name="First National Bank",
                idempotency_key="deposit-request-1",
            ),
            {"id": "admin-1", "_active_company_id": server.DEFAULT_COMPANY_ID},
        ))
    assert error.value.status_code == 403


def test_bank_deposits_are_restricted_to_superiqfoam(monkeypatch):
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.create_bank_deposit(
            server.BankDepositIn(
                amount=100,
                date="2026-12-14",
                bank_name="First National Bank",
                idempotency_key="deposit-request-1",
            ),
            global_owner("iqfoam-manufactoring"),
        ))
    assert error.value.status_code == 403


@pytest.mark.parametrize("invalid_date", ["14-12-2026", "2026-02-30", "2026-1-01"])
def test_bank_deposit_requires_a_valid_iso_date(invalid_date):
    with pytest.raises(ValidationError):
        server.BankDepositIn(
            amount=100,
            date=invalid_date,
            bank_name="First National Bank",
            idempotency_key="deposit-request-1",
        )


def test_daily_report_lists_bank_deposits_separately_from_payments_and_expenses(monkeypatch):
    deposit = {
        "id": "deposit-1",
        "date": "2026-12-14",
        "amount": 1250,
        "bank_name": "First National Bank",
        "reference": "DEP-123",
        "notes": "Cash deposit",
    }

    async def daily_records(collection, _selected_date, conditions=None, sort_field="date"):
        if collection == "bank_deposits":
            assert conditions == {"voided": {"$ne": True}, "archived": {"$ne": True}}
            return [deposit]
        return []

    class EmptyInvoices:
        def find(self, *_args, **_kwargs):
            raise AssertionError("No linked invoices should be queried")

    class ReportDatabase:
        invoices = EmptyInvoices()

        def __getitem__(self, collection):
            assert collection == "invoices"
            return self.invoices

    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.test")
    monkeypatch.setattr(server, "daily_report_records", daily_records)
    monkeypatch.setattr(server, "db", ReportDatabase())
    monkeypatch.setattr(server, "today_str", lambda: "2026-12-14")

    report = asyncio.run(server.get_daily_report(
        "2026-12-14",
        global_owner(),
    ))

    assert report["bank_deposits"] == [{
        "id": "deposit-1",
        "bank_name": "First National Bank",
        "amount": 1250,
        "reference": "DEP-123",
        "notes": "Cash deposit",
    }]
    assert report["totals"]["bank_deposits"] == 1250
    assert report["payments"] == []
    assert report["totals"]["received"] == 0
    assert report["expenses"] == []
    assert report["totals"]["expenses"] == 0


def test_global_owner_can_void_bank_deposit_and_audit_it(monkeypatch):
    deposits = VoidableDepositCollection({
        "id": "deposit-1",
        "date": "2026-12-14",
        "amount": 1250,
        "bank_name": "First National Bank",
        "reference": "DEP-123",
        "notes": "Cash deposit",
    })
    audits = []

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    monkeypatch.setattr(server, "db", SimpleNamespace(bank_deposits=deposits))
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    monkeypatch.setattr(server, "log_audit", log_audit)

    result = asyncio.run(server.void_bank_deposit("deposit-1", global_owner()))

    assert result == {"id": "deposit-1", "voided": True}
    assert deposits.row["voided"] is True
    assert deposits.row["voided_by"] == "owner-1"
    assert audits[0][0][0:3] == ("bank_deposit", "deposit-1", "voided")


def test_non_owner_cannot_void_bank_deposit(monkeypatch):
    def deny(_user):
        raise HTTPException(403, "Global Owner access required")

    monkeypatch.setattr(server, "require_global_owner", deny)

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.void_bank_deposit("deposit-1", {"id": "admin-1"}))

    assert error.value.status_code == 403
