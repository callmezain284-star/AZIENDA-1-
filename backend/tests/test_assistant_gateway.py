import asyncio

import pytest
from fastapi import HTTPException

import server


class GatewayResponse:
    status_code = 200

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def aiter_lines(self):
        yield 'data: {"choices":[{"delta":{"content":"Risposta"}}]}'
        yield "data: [DONE]"


class GatewayClient:
    def __init__(self, requests):
        self.requests = requests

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
        return GatewayResponse()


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


def test_gateway_stream_uses_backend_secret_and_only_read_tools(monkeypatch):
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
    assert {
        tool["function"]["name"] for tool in request["body"]["tools"]
    } == {"search_customers", "search_invoices", "search_orders", "search_stock"}
    assert "test-gateway-secret" not in str(events)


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
