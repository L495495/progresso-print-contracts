import { describe, expect, it, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { insertGenerationLog, GenerationLogError } from "./generation-log";
import type { Database } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

afterEach(() => vi.restoreAllMocks());

function supabaseStub(error: { message: string } | null) {
  const insert = vi.fn(async (_row: Record<string, unknown>) => ({ error }));
  const from = vi.fn(() => ({ insert }));
  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    insert,
  };
}

describe("insertGenerationLog", () => {
  it("grava a coluna real `detail` e nunca `payload`", async () => {
    const s = supabaseStub(null);
    const res = await insertGenerationLog(s.client, {
      contract_id: "c1",
      step: "document_generate",
      status: "success",
      message: "ok",
      detail: { a: 1 },
    });
    expect(res).toEqual({ ok: true });
    expect(s.from).toHaveBeenCalledWith("generation_logs");
    const row = s.insert.mock.calls[0]?.[0] ?? {};
    expect(row).toMatchObject({
      contract_id: "c1",
      step: "document_generate",
      status: "success",
      message: "ok",
      detail: { a: 1 },
    });
    expect(Object.keys(row)).not.toContain("payload");
  });

  it("não engole erro: retorna o erro e reporta no console", async () => {
    const s = supabaseStub({ message: "column payload does not exist" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await insertGenerationLog(s.client, {
      contract_id: "c1",
      step: "email_send",
      status: "success",
    });
    expect(res).toEqual({ ok: false, error: "column payload does not exist" });
    expect(spy).toHaveBeenCalledOnce();
  });

  it("propaga o erro quando o passo é crítico", async () => {
    const s = supabaseStub({ message: "boom" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      insertGenerationLog(
        s.client,
        { contract_id: "c1", step: "deal_create", status: "error" },
        { critical: true },
      ),
    ).rejects.toBeInstanceOf(GenerationLogError);
  });

  it("não registra dados sensíveis no console (somente contract_id, step e erro)", async () => {
    const s = supabaseStub({ message: "db down" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await insertGenerationLog(s.client, {
      contract_id: "c1",
      step: "email_send",
      status: "error",
      message: "cliente@exemplo.com falhou",
      detail: { recipient: "cliente@exemplo.com", token: "segredo" },
    });
    const logged = String(spy.mock.calls[0]?.[0] ?? "");
    expect(logged).not.toContain("cliente@exemplo.com");
    expect(logged).not.toContain("segredo");
    expect(logged).toContain("contract_id=c1");
  });
});

describe("auditoria de source: nenhum fluxo pode gravar `payload` em generation_logs", () => {
  const files = [
    "src/lib/contracts.functions.ts",
    "src/lib/retry.functions.ts",
    "src/lib/email-provider.server.ts",
  ];

  it.each(files)("%s usa o helper central e não escreve payload", (file) => {
    const src = readFileSync(file, "utf8");
    expect(src).not.toMatch(/payload\s*:/);
    expect(src).not.toMatch(/from\(["']generation_logs["']\)/);
    expect(src).toContain("insertGenerationLog");
  });
});