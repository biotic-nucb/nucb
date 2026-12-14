import { afterEach, describe, expect, it, vi } from "vitest";
import { api, mcpUrl, uploadDocumentAsset } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("maps the versioned API base to the MCP endpoint", () => {
    expect(mcpUrl("http://localhost:3000/api/v1")).toBe(
      "http://localhost:3000/mcp",
    );
    expect(mcpUrl("https://nucb.example/private-beta/api/v1")).toBe(
      "https://nucb.example/private-beta/mcp",
    );
    expect(mcpUrl("/api/v1")).toBe(`${window.location.origin}/mcp`);
  });

  it("adds JSON content type for JSON requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api("/example", {
      method: "POST",
      body: JSON.stringify({ value: 1 }),
    });
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(options.headers).get("content-type")).toBe(
      "application/json",
    );
    expect(new Headers(options.headers).has("x-nucb-user")).toBe(false);
    expect(options.credentials).toBe("include");
  });

  it("never sends a client-selected identity", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await api("/example");

    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(options.headers).has("x-nucb-user")).toBe(false);
    expect(options.credentials).toBe("include");
  });

  it("leaves multipart content type and boundary generation to the browser", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "asset_Q7M4W8K2XP" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await uploadDocumentAsset(
      "doc_C8VQN2S4WY",
      new File(["image"], "plot.png", { type: "image/png" }),
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://localhost:3000/documents/doc_C8VQN2S4WY/assets",
    );
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(options.body).toBeInstanceOf(FormData);
    expect(new Headers(options.headers).has("content-type")).toBe(false);
  });

  it("surfaces problem details", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            type: "https://nucb.local/problems/not_found",
            title: "Document not found",
            detail: "Document not found",
            status: 404,
            code: "NOT_FOUND",
            requestId: "request-1",
          }),
          {
            status: 404,
            headers: { "content-type": "application/problem+json" },
          },
        ),
      ),
    );

    await expect(api("/missing")).rejects.toMatchObject({
      status: 404,
      message: "Document not found",
    });
  });
});
