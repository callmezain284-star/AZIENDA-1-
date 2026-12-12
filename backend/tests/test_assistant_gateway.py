import asyncio
import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import server


class GatewayResponse:
    def __init__(self, status_code=200, body=b""):
        self.status_code = status_code
        self.body = body

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def aread(self):
        return self.body

    async def aiter_lines(self):
        yield 'data: {"choices":[{"delta":{"content":"Risposta"}}]}'
        yield "data: [DONE]"


class GatewayClient:
    def __init__(self, requests, response=None):
        self.requests = requests
        self.response = response or GatewayResponse()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    def stream(self, method, url, *, headers, json):
        self.requests.append({
            "method": method,
            "url": url,
            "headers": headers,
            "body": json,
        })
        return self.response


@pytest.mark.parametrize(
    ("url", "secret"),
    [
        (None, "configured-secret"),
        ("https://gateway.example/v1/chat/completions", None),
        ("placeholder", "configured-secret"),
        ("https://gateway.example/v1/chat/completions", "placeholder"),
    ],
)
def test_gateway_rejects_missing_or_placeholder_configuration(monkeypatch, url, secret):
    for key, value in (("AI_GATEWAY_URL", url), ("AI_GATEWAY_SECRET", secret)):
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)

    async def request():
        return await server.assistant_chat(
            server.AssistantIn(message="Ciao"),
            {"id": "owner-1"},
        )

    with pytest.raises(HTTPException) as error:
        asyncio.run(request())

    assert error.value.status_code == 503
    assert "AI_GATEWAY_URL" in error.value.detail
    assert "AI_GATEWAY_SECRET" in error.value.detail
    assert "placeholder" not in error.value.detail


def test_gateway_stream_uses_worker_compatible_read_tools(monkeypatch):
    requests = []
    secret = "test-gateway-secret"
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", secret)
    monkeypatch.setattr(
        server.httpx,
        "AsyncClient",
        lambda **_kwargs: GatewayClient(requests),
    )

    async def stream():
        return [
            event async for event in server._assistant_gateway_chat_stream([
                {"role": "system", "content": "System rules"},
                {"role": "user", "content": "Search stock"},
            ])
        ]

    events = asyncio.run(stream())

    assert events == [{"type": "delta", "content": "Risposta"}]
    request = requests[0]
    assert request["method"] == "POST"
    assert request["url"] == "https://gateway.example/v1/chat/completions"
    assert request["headers"]["Authorization"] == f"Bearer {secret}"
    assert request["headers"]["User-Agent"] == "superiqfoam-erp-assistant/1.0"
    assert request["body"]["messages"] == [
        {"role": "system", "content": "System rules"},
        {"role": "user", "content": "Search stock"},
    ]
    tool_names = {
        tool["function"]["name"] for tool in request["body"]["tools"]
    }
    assert tool_names == {
        "search_customers",
        "search_invoices",
        "search_orders",
        "search_stock",
    }
    assert "test-gateway-secret" not in str(events)


def test_all_price_lookup_returns_active_zone_prices(monkeypatch):
    captured = {}

    async def listall(collection, filters, *, sort, limit):
        captured.update({
            "collection": collection,
            "filters": filters,
            "sort": sort,
            "limit": limit,
        })
        return [
            {"zone": 1, "category": "Foam", "size": "910x100", "price": 100, "confirmed": True},
            {"zone": 2, "category": "Foam", "size": "910x100", "price": None, "confirmed": False},
        ]

    monkeypatch.setattr(server, "listall", listall)

    result = asyncio.run(server.assistant_data_tool("get_all_prices", {}, {"id": "owner-1"}))

    assert result["prices"] == [
        {"zone": 1, "category": "Foam", "size": "910x100", "price": 100, "confirmed": True},
        {"zone": 2, "category": "Foam", "size": "910x100", "price": None, "confirmed": False},
    ]
    assert captured == {
        "collection": "prices",
        "filters": {"archived": {"$ne": True}, "active": {"$ne": False}},
        "sort": ("zone", 1),
        "limit": 5000,
    }


def test_gateway_stream_can_run_without_tools_for_structured_extraction(monkeypatch):
    requests = []
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(
        server.httpx,
        "AsyncClient",
        lambda **_kwargs: GatewayClient(requests),
    )

    async def stream():
        return [
            event async for event in server._assistant_gateway_chat_stream(
                [{"role": "user", "content": "Extract invoice details"}],
                include_tools=False,
            )
        ]

    events = asyncio.run(stream())

    assert events == [{"type": "delta", "content": "Risposta"}]
    assert "tools" not in requests[0]["body"]
    assert "tool_choice" not in requests[0]["body"]


def test_gateway_includes_worker_detail_for_bad_request(monkeypatch):
    requests = []
    response = GatewayResponse(
        status_code=400,
        body=json.dumps({"error": {"message": "Unsupported tool schema"}}).encode(),
    )
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(
        server.httpx,
        "AsyncClient",
        lambda **_kwargs: GatewayClient(requests, response),
    )

    async def stream():
        return [
            event async for event in server._assistant_gateway_chat_stream([
                {"role": "system", "content": "System rules"},
                {"role": "user", "content": "Search stock"},
            ])
        ]

    with pytest.raises(server.AssistantGatewayError, match="Unsupported tool schema"):
        asyncio.run(stream())


def test_gateway_system_prompt_bounds_large_erp_snapshots():
    snapshot = {
        "today": "2026-12-12",
        "timezone": "Africa/Johannesburg",
        "currency": "ZAR",
        "totals": {"outstanding": 1234},
        "stock": [{"product": f"product-{index}", "size": "large", "current": 10} for index in range(500)],
        "open_invoices": [{"number": f"invoice-{index}", "customer": "Customer"} for index in range(500)],
    }

    prompt = server.assistant_gateway_system_message(snapshot)

    assert len(prompt) <= server.AI_GATEWAY_MESSAGE_MAX_CHARS
    assert '"preview_record_counts": {"open_invoices": 500, "stock": 500}' in prompt
    assert "limited previews, not complete lists" in prompt
    assert "the user saves it manually in the form" in prompt


@pytest.mark.parametrize(
    ("language", "language_name"),
    [("it", "Italian"), ("en", "English"), ("ur", "Urdu")],
)
def test_gateway_system_prompt_uses_detected_response_language(language, language_name):
    prompt = server.assistant_gateway_system_message({}, language=language)

    assert f"The detected user language is {language_name}" in prompt
    assert f"Reply in {language_name}" in prompt


def test_invoice_draft_extraction_uses_gateway_without_tools_or_erp_writes(monkeypatch):
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    captured = {}

    async def reference_data(message):
        captured["reference_message"] = message
        return {
            "known_customers": ["Rossi"],
            "available_invoice_items": [
                {"category": "Foam", "size": "910x100", "zones": [1, 2], "stocked": False},
            ],
            "available_invoice_categories": ["Foam"],
        }

    monkeypatch.setattr(server, "assistant_invoice_reference_data", reference_data)

    async def stream(messages, *, include_tools=True):
        captured["messages"] = messages
        captured["include_tools"] = include_tools
        yield {
            "type": "delta",
            "content": '{"customer_name":"Rossi","made_by":"Marta","zone":2,"destination":"Durban","items":[{"category":"Foam","size":"910x100","qty":3,"unit_price":125.5}]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_invoice_draft(
            server.AssistantInvoiceDraftIn(
                message="Rossi کے لیے 3 Foam 910x100 invoice بنائیں، zone 2, destination Durban",
                language="ur",
                current_draft=server.AssistantInvoiceDraftState(
                    customer_name="Rossi",
                    made_by="Marta",
                    destination="Johannesburg",
                    items=[server.AssistantInvoiceDraftItem(category="Foam", size="910x100", qty=1)],
                ),
            ),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result == {
        "customer_name": "Rossi",
        "made_by": "Marta",
        "zone": 2,
        "destination": "Durban",
        "items": [{"category": "Foam", "size": "910x100", "qty": 3.0, "unit_price": 125.5}],
    }
    assert captured["include_tools"] is False
    assert "current_draft" in captured["messages"][1]["content"]
    assert "Urdu" in captured["messages"][0]["content"]
    assert "unit_price only when the user explicitly states a price" in captured["messages"][0]["content"]
    assert "delivery destination" in captured["messages"][0]["content"]
    assert "بنائیں" in captured["messages"][1]["content"]
    prompt_data = json.loads(captured["messages"][1]["content"])
    assert prompt_data["known_customers"] == ["Rossi"]
    assert prompt_data["current_draft"]["destination"] == "Johannesburg"
    assert prompt_data["available_invoice_items"][0]["zones"] == [1, 2]
    assert prompt_data["available_invoice_categories"] == ["Foam"]
    assert captured["reference_message"].startswith("Rossi")
    assert "test-gateway-secret" not in str(captured["messages"])


def test_order_draft_extraction_uses_gateway_without_tools(monkeypatch):
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    captured = {}

    async def reference_data(message):
        captured["reference_message"] = message
        return {
            "known_customers": ["Rossi"],
            "available_invoice_items": [
                {"category": "Foam", "size": "910x100", "zones": [1, 2], "stocked": False},
            ],
            "available_invoice_categories": ["Foam"],
        }

    monkeypatch.setattr(server, "assistant_invoice_reference_data", reference_data)

    async def stream(messages, *, include_tools=True):
        captured["messages"] = messages
        captured["include_tools"] = include_tools
        yield {
            "type": "delta",
            "content": '{"customer":"Rossi","products":[{"product":"Foam","dimension":"910x100","quantity":3}]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_order_draft(
            server.AssistantOrderDraftIn(
                message="Crea un ordine per Rossi: 3 Foam 910x100",
                language="it",
                current_draft=server.AssistantOrderDraftState(
                    customer_name="Rossi",
                    items=[server.AssistantOrderDraftItem(category="Foam", size="910x100", qty=1)],
                ),
            ),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result == {
        "customer_name": "Rossi",
        "items": [{"category": "Foam", "size": "910x100", "qty": 3.0}],
    }
    assert captured["include_tools"] is False
    assert captured["reference_message"].startswith("Crea un ordine")
    assert "known_customers" in captured["messages"][1]["content"]
    assert "current_draft" in captured["messages"][1]["content"]
    assert "available_invoice_items" in captured["messages"][1]["content"]
    assert "Never invent a customer" in captured["messages"][0]["content"]
    assert "test-gateway-secret" not in str(captured["messages"])


def test_invoice_reference_data_selects_relevant_customers_and_catalog_items(monkeypatch):
    class Cursor:
        def __init__(self, rows):
            self.rows = rows

        def sort(self, *_args):
            return self

        def limit(self, *_args):
            return self

        async def to_list(self, *, length):
            return self.rows[:length]

    class Collection:
        def __init__(self, rows):
            self.rows = rows

        def find(self, *_args):
            return Cursor(self.rows)

    monkeypatch.setattr(server, "db", SimpleNamespace(
        customers=Collection([
            {"name": "Rossi Textile"},
            {"name": "Another Customer"},
        ]),
        prices=Collection([
            {"zone": 1, "category": "Foam", "size": "910x100"},
            {"zone": 2, "category": "Foam", "size": "910x100"},
            {"zone": 1, "category": "Cotton", "size": "1000x200"},
        ]),
        stock=Collection([
            {"product": "Foam", "size": "910x100"},
        ]),
    ))

    result = asyncio.run(server.assistant_invoice_reference_data(
        "Create invoice for Rossi Textile: 3 Foam 910x100 in zone 2",
    ))

    assert result == {
        "known_customers": ["Rossi Textile"],
        "available_invoice_categories": ["Foam", "Cotton"],
        "available_invoice_items": [
            {"category": "Foam", "size": "910x100", "zones": [1, 2], "stocked": True},
        ],
    }


def test_invoice_draft_extraction_rejects_invalid_model_output(monkeypatch):
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)

    async def stream(_messages, *, include_tools=True):
        yield {"type": "delta", "content": '{"zone":3}'}

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_invoice_draft(
            server.AssistantInvoiceDraftIn(message="imposta zona 3"),
            {"id": "owner-1"},
        )

    with pytest.raises(HTTPException) as error:
        asyncio.run(request())

    assert error.value.status_code == 502
    assert "bozza invoice" in error.value.detail
