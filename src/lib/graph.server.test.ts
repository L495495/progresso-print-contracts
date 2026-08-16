import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetGraphTokenCache,
  buildGraphSendMailPayload,
  getGraphAccessToken,
  GRAPH_MAX_ATTACHMENT_BYTES,
  GraphEnvError,
  GraphSendError,
  loadGraphEnv,
  sendGraphEmail,
} from "./graph.server";

const FULL_ENV = {
  MICROSOFT_TENANT_ID: "tenant-abc",
  MICROSOFT_CLIENT_ID: "client-123",
  MICROSOFT_CLIENT_SECRET: "shhh",
  MICROSOFT_SENDER_EMAIL: "faturamento@progressoprint.com.br",
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

afterEach(() => {
  __resetGraphTokenCache();
  vi.restoreAllMocks();
});

describe("loadGraphEnv", () => {
  it("aceita quando todas as variáveis estão presentes", () => {
    const env = loadGraphEnv(FULL_ENV);
    expect(env.senderEmail).toBe("faturamento@progressoprint.com.br");
  });

  it("lista todas as variáveis ausentes em GraphEnvError", () => {
    try {
      loadGraphEnv({});
      throw new Error("deveria ter lançado");
    } catch (e) {
      expect(e).toBeInstanceOf(GraphEnvError);
      const err = e as GraphEnvError;
      expect(err.missing).toEqual([
        "MICROSOFT_TENANT_ID",
        "MICROSOFT_CLIENT_ID",
        "MICROSOFT_CLIENT_SECRET",
        "MICROSOFT_SENDER_EMAIL",
      ]);
    }
  });
});

describe("getGraphAccessToken", () => {
  it("faz POST client_credentials e cacheia até quase o expires_in", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));
    const now = vi.fn().mockReturnValue(1_000_000);
    const first = await getGraphAccessToken(env, fetchImpl, now);
    const second = await getGraphAccessToken(env, fetchImpl, now);
    expect(first).toBe("tok-1");
    expect(second).toBe("tok-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toContain("/tenant-abc/oauth2/v2.0/token");
    expect(init?.method).toBe("POST");
    expect(String(init?.body)).toContain("scope=https%3A%2F%2Fgraph.microsoft.com%2F.default");
    expect(String(init?.body)).toContain("grant_type=client_credentials");
  });

  it("propaga GraphSendError em 401", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: "invalid_client" }, { status: 401 }));
    await expect(getGraphAccessToken(env, fetchImpl)).rejects.toBeInstanceOf(GraphSendError);
  });
});

describe("buildGraphSendMailPayload", () => {
  it("monta message com from/replyTo/attachments no formato do Graph", () => {
    const env = loadGraphEnv(FULL_ENV);
    const payload = buildGraphSendMailPayload(
      {
        to: "cliente@x.com",
        subject: "Assunto",
        html: "<p>Oi</p>",
        replyTo: "faturamento@progressoprint.com.br",
        attachments: [
          { filename: "c.pdf", contentBase64: "AAAA", contentType: "application/pdf" },
        ],
      },
      env,
    );
    expect(payload.saveToSentItems).toBe(true);
    const message = payload.message as Record<string, unknown>;
    expect((message.from as { emailAddress: { address: string } }).emailAddress.address).toBe(
      "faturamento@progressoprint.com.br",
    );
    expect((message.replyTo as Array<unknown>).length).toBe(1);
    const atts = message.attachments as Array<Record<string, unknown>>;
    expect(atts[0]["@odata.type"]).toBe("#microsoft.graph.fileAttachment");
    expect(atts[0].contentBytes).toBe("AAAA");
  });

  it("rejeita quando a soma dos anexos ultrapassa o limite", () => {
    const env = loadGraphEnv(FULL_ENV);
    // 15 MB de base64 → ~11 MB decodificado, acima do limite de 10 MB.
    const big = "A".repeat(15 * 1024 * 1024);
    expect(() =>
      buildGraphSendMailPayload(
        {
          to: "x@y.com",
          subject: "s",
          html: "h",
          attachments: [{ filename: "f.pdf", contentBase64: big, contentType: "application/pdf" }],
        },
        env,
      ),
    ).toThrowError(/excede/);
    expect(GRAPH_MAX_ATTACHMENT_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("sendGraphEmail", () => {
  const okAttachment = {
    filename: "c.pdf",
    contentBase64: "AAAA",
    contentType: "application/pdf",
  };

  it("trata 202 como aceito e retorna requestId", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok", expires_in: 3600 }))
      .mockResolvedValueOnce(
        new Response(null, { status: 202, headers: { "request-id": "req-xyz" } }),
      );
    const res = await sendGraphEmail(
      { to: "a@b.com", subject: "s", html: "h", attachments: [okAttachment] },
      { env, fetchImpl },
    );
    expect(res.ok).toBe(true);
    expect(res.status).toBe(202);
    expect(res.requestId).toBe("req-xyz");
    const [, initSend] = fetchImpl.mock.calls[1]!;
    const headers = new Headers(initSend?.headers);
    expect(headers.get("Authorization")).toBe("Bearer tok");
  });

  it("falha em 401 com GraphSendError e sem vazar segredo", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok", expires_in: 3600 }))
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "InvalidAuthenticationToken" } }, { status: 401 }),
      );
    const err = await sendGraphEmail(
      { to: "a@b.com", subject: "s", html: "h", attachments: [okAttachment] },
      { env, fetchImpl },
    ).catch((e) => e);
    expect(err).toBeInstanceOf(GraphSendError);
    expect((err as GraphSendError).status).toBe(401);
    expect((err as GraphSendError).code).toBe("InvalidAuthenticationToken");
    expect((err as GraphSendError).message).not.toContain("shhh");
  });

  it("falha em 403 (permissão Mail.Send ausente)", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok", expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ error: { code: "ErrorAccessDenied" } }, { status: 403 }));
    await expect(
      sendGraphEmail(
        { to: "a@b.com", subject: "s", html: "h", attachments: [okAttachment] },
        { env, fetchImpl },
      ),
    ).rejects.toMatchObject({ status: 403, code: "ErrorAccessDenied" });
  });

  it("falha em 429 rate limit", async () => {
    const env = loadGraphEnv(FULL_ENV);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok", expires_in: 3600 }))
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "TooManyRequests" } }, { status: 429 }),
      );
    await expect(
      sendGraphEmail(
        { to: "a@b.com", subject: "s", html: "h", attachments: [okAttachment] },
        { env, fetchImpl },
      ),
    ).rejects.toMatchObject({ status: 429 });
  });
});