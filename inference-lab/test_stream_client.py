"""Checks the streaming client's timing and token counting against a fake
OpenAI-compatible server (httpx.MockTransport). No GPU needed."""
import asyncio
import json

import httpx

import run_matrix


def sse(*chunks):
    return "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"


def test_stream_one_reads_first_token_and_usage(monkeypatch):
    body = sse(
        {"choices": [{"delta": {"role": "assistant"}}]},
        {"choices": [{"delta": {"content": "Hello"}}]},
        {"choices": [{"delta": {"content": " there"}}]},
        {"choices": [], "usage": {"completion_tokens": 2}},
    )

    def handler(request):
        sent = json.loads(request.content)
        assert sent["stream_options"] == {"include_usage": True} and sent["temperature"] == 0
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await run_matrix.stream_one(client, "http://x/v1", "m", "hi", 8)

    rec = asyncio.run(go())
    assert rec.ok and rec.output_tokens == 2
    assert rec.first_token is not None and rec.start <= rec.first_token <= rec.end


def test_stream_one_marks_http_errors():
    async def go():
        transport = httpx.MockTransport(lambda r: httpx.Response(500, text="boom"))
        async with httpx.AsyncClient(transport=transport) as client:
            return await run_matrix.stream_one(client, "http://x/v1", "m", "hi", 8)

    rec = asyncio.run(go())
    assert not rec.ok and rec.output_tokens == 0
