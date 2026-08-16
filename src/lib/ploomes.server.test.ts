import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadBinary,
  fetchPloomesDocumentBinary,
  generatePloomesDocument,
  SERIAL_FIELD_KEY,
} from "./ploomes.server";

describe("generatePloomesDocument — vínculo de equipamentos", () => {
  const equipment = [
    { name: "Impressora A", serial_number: " SN-1 " },
    { name: "Impressora B", serial_number: "SN-2" },
  ];

  function setupOk() {
    const calls: { method: string; url: string; body: string }[] = [];
    mockFetch(async (url, init) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      calls.push({ method, url: u, body: String(init?.body ?? "") });
      if (u.includes("/Products?")) {
        const id = /Impressora(\+|%20|\s)A/.test(u) ? 11 : 22;
        return new Response(JSON.stringify({ value: [{ Id: id, Name: "x" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ value: [{ Id: 999 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    return calls;
  }

  it("resolve produtos, cria documento, faz PATCH Sections e PATCH vazio nessa ordem", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    const calls = setupOk();

    const docId = await generatePloomesDocument(1, 2, equipment);
    expect(docId).toBe(999);

    const seq = calls.map((c) => `${c.method} ${c.url.split("public-api2.ploomes.com")[1]}`);
    expect(seq[0]).toContain("GET /Products?");
    expect(seq[1]).toContain("GET /Products?");
    expect(seq[2]).toBe("POST /Documents");
    expect(seq[3]).toBe("PATCH /Documents(999)");
    expect(seq[4]).toBe("PATCH /Documents(999)");
    expect(calls.length).toBe(5);

    const patch = JSON.parse(calls[3].body);
    expect(patch).toEqual({
      Id: 999,
      Sections: [
        {
          Code: 0,
          Total: 0,
          Products: [
            {
              ProductId: 11,
              Ordination: 0,
              Total: null,
              Parts: [],
              OtherProperties: [
                { FieldKey: SERIAL_FIELD_KEY, StringValue: "SN-1" },
              ],
            },
            {
              ProductId: 22,
              Ordination: 1,
              Total: null,
              Parts: [],
              OtherProperties: [
                { FieldKey: SERIAL_FIELD_KEY, StringValue: "SN-2" },
              ],
            },
          ],
        },
      ],
    });

    expect(calls[4].body).toBe("{}");
  });

  it("não envia Products no POST /Documents", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    const calls = setupOk();
    await generatePloomesDocument(1, 2, equipment);
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).not.toContain("Products");
  });

  it("falha antes de criar o documento quando o produto não existe", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    const calls: string[] = [];
    mockFetch(async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      return new Response(JSON.stringify({ value: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    await expect(generatePloomesDocument(1, 2, equipment)).rejects.toThrow(
      /Produto não encontrado/,
    );
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("propaga erro quando o PATCH de regeneração falha", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    let patches = 0;
    mockFetch(async (url, init) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (u.includes("/Products?")) {
        return new Response(JSON.stringify({ value: [{ Id: 11 }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "PATCH") {
        patches += 1;
        if (patches === 2) return new Response("boom", { status: 500 });
      }
      return new Response(JSON.stringify({ value: [{ Id: 999 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    await expect(
      generatePloomesDocument(1, 2, [equipment[0]]),
    ).rejects.toThrow(/Ploomes 500/);
  });
});

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

function pdfBytes(sizeExtra = 0): Uint8Array {
  const head = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  if (sizeExtra <= 0) return head;
  const out = new Uint8Array(head.length + sizeExtra);
  out.set(head, 0);
  return out;
}

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(impl as unknown as typeof fetch));
}

describe("downloadBinary — User-Key scoping", () => {
  it("NÃO envia User-Key para Azure Blob", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    const seen: Headers[] = [];
    mockFetch(async (_u, init) => {
      seen.push(new Headers(init?.headers as HeadersInit | undefined));
      return new Response(pdfBytes().buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    });
    await downloadBinary("https://x.blob.core.windows.net/a.pdf?sig=y", true);
    expect(seen[0].get("User-Key")).toBeNull();
  });

  it("envia User-Key para host ploomes.com quando useKey=true", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    const seen: Headers[] = [];
    mockFetch(async (_u, init) => {
      seen.push(new Headers(init?.headers as HeadersInit | undefined));
      return new Response(pdfBytes().buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    });
    await downloadBinary("https://public-api2.ploomes.com/x.pdf", true);
    expect(seen[0].get("User-Key")).toBe("sekret");
  });

  it("rejeita Content-Length > 10 MB", async () => {
    mockFetch(async () =>
      new Response((new Uint8Array(0)).buffer as ArrayBuffer, {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(11 * 1024 * 1024),
        },
      }),
    );
    await expect(
      downloadBinary("https://x.blob.core.windows.net/a.pdf", false),
    ).rejects.toThrow(/10 MB/);
  });

  it("propaga HTTP 404", async () => {
    mockFetch(async () => new Response("nope", { status: 404 }));
    await expect(
      downloadBinary("https://x.blob.core.windows.net/a.pdf", false),
    ).rejects.toThrow(/HTTP 404/);
  });
});

describe("fetchPloomesDocumentBinary", () => {
  const PLOOMES = "https://public-api2.ploomes.com";
  const BLOB = "https://stgploomescrmprd01.blob.core.windows.net";

  it("usa DocumentUrl (Azure Blob), sem User-Key no blob, sem $expand", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async (url, init) => {
      const u = String(url);
      if (u.startsWith(PLOOMES)) {
        expect(u).not.toContain("Attachments");
        expect(u).toContain("Id+eq+400728409");
        return new Response(
          JSON.stringify({
            value: [{ Id: 400728409, DocumentUrl: `${BLOB}/foo.pdf?sig=x` }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const h = new Headers(init?.headers as HeadersInit | undefined);
      expect(h.get("User-Key")).toBeNull();
      return new Response(pdfBytes(64).buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    });

    const r = await fetchPloomesDocumentBinary(400728409, "Empresa X Ltda");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.fieldSource).toBe("Document.DocumentUrl");
      expect(r.binary.filename).toMatch(/^Contrato-.+\.pdf$/);
      expect(r.binary.contentType).toContain("application/pdf");
      expect(r.binary.contentBase64.length).toBeGreaterThan(0);
    }
  });

  it("falha com 'não encontrado' quando value=[]", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async () =>
      new Response(JSON.stringify({ value: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 1,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/não encontrado/);
  });

  it("400 do Ploomes vira reason", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async () => new Response("bad", { status: 400 }));
    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 1,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/GET \/Documents falhou/);
  });

  it("rejeita Content-Type inválido (HTML)", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async (url) => {
      if (String(url).startsWith(PLOOMES)) {
        return new Response(
          JSON.stringify({ value: [{ Id: 1, DocumentUrl: `${BLOB}/a.pdf` }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("<html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    });
    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 1,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(r.ok).toBe(false);
  });

  it("rejeita PDF sem assinatura mágica %PDF-", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async (url) => {
      if (String(url).startsWith(PLOOMES)) {
        return new Response(
          JSON.stringify({ value: [{ Id: 1, DocumentUrl: `${BLOB}/a.pdf` }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response((new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])).buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    });
    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 1,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(r.ok).toBe(false);
  });

  it("faz polling quando DocumentUrl demora e só retorna após o PDF válido aparecer", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    let documentReads = 0;
    mockFetch(async (url) => {
      if (String(url).startsWith(PLOOMES)) {
        documentReads += 1;
        return new Response(
          JSON.stringify({
            value: [
              documentReads === 1
                ? { Id: 1 }
                : { Id: 1, DocumentUrl: `${BLOB}/delayed.pdf` },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(pdfBytes(32).buffer as ArrayBuffer, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    });

    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 2,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });

    expect(documentReads).toBe(2);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.fieldSource).toBe("Document.DocumentUrl");
  });

  it("retorna timeout claro quando DocumentUrl não aparece após as tentativas", async () => {
    process.env.PLOOMES_USER_KEY = "sekret";
    mockFetch(async () =>
      new Response(JSON.stringify({ value: [{ Id: 1 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const r = await fetchPloomesDocumentBinary(1, "X", {
      maxAttempts: 2,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/após 2 tentativa/);
  });
});
