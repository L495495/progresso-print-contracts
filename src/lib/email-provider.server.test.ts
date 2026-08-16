import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  ACTIVE_CONTRACT_EMAIL_PROVIDER,
  ContractEmailFlowError,
  ContractEmailPersistenceError,
  assertContractEmailEnv,
  sendContractEmail,
  sendContractEmailForContract,
  type ContractEmailInput,
  type ContractEmailResult,
} from "./email-provider.server";
import type { Database } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DocumentBinaryResult } from "./ploomes.server";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("provider ativo", () => {
  it("é microsoft_graph — Resend permanece apenas como código inativo", () => {
    expect(ACTIVE_CONTRACT_EMAIL_PROVIDER).toBe("microsoft_graph");
  });
});

describe("assertContractEmailEnv", () => {
  it("reporta todas as variáveis ausentes quando o env está vazio", () => {
    for (const k of [
      "MICROSOFT_TENANT_ID",
      "MICROSOFT_CLIENT_ID",
      "MICROSOFT_CLIENT_SECRET",
      "MICROSOFT_SENDER_EMAIL",
    ]) delete process.env[k];
    const r = assertContractEmailEnv();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.missing).toContain("MICROSOFT_TENANT_ID");
      expect(r.missing).toContain("MICROSOFT_SENDER_EMAIL");
    }
  });

  it("passa quando todas as variáveis estão presentes", () => {
    process.env.MICROSOFT_TENANT_ID = "t";
    process.env.MICROSOFT_CLIENT_ID = "c";
    process.env.MICROSOFT_CLIENT_SECRET = "s";
    process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
    expect(assertContractEmailEnv()).toEqual({ ok: true });
  });
});

describe("sendContractEmail (política de anexo obrigatório)", () => {
  it("recusa envio sem anexo, mesmo com env válido", async () => {
    process.env.MICROSOFT_TENANT_ID = "t";
    process.env.MICROSOFT_CLIENT_ID = "c";
    process.env.MICROSOFT_CLIENT_SECRET = "s";
    process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
    await expect(
      sendContractEmail({
        to: "x@y.com",
        subject: "s",
        html: "h",
        attachments: [],
      }),
    ).rejects.toThrowError(/anexo/i);
  });
});

type FakeDbOptions = {
  contract?: {
    id: string;
    recipient_email: string;
    client_id: string;
    ploomes_document_id: number | null;
  };
  client?: { razao_social: string | null };
  equipmentCount?: number;
  failEmailInsert?: string;
  failContractUpdate?: string;
};

function makeSupabaseFake(opts: FakeDbOptions = {}) {
  const inserts: Array<{ table: string; payload: unknown }> = [];
  const updates: Array<{ table: string; payload: unknown; column: string; value: unknown }> = [];
  const order: string[] = [];
  const contract = opts.contract ?? {
    id: "contract-1",
    recipient_email: "cliente@exemplo.com",
    client_id: "client-1",
    ploomes_document_id: 400,
  };
  const client = opts.client ?? { razao_social: "Cliente Teste Ltda" };

  const supabase = {
    from(table: string) {
      return {
        insert(payload: unknown) {
          inserts.push({ table, payload });
          order.push(`insert:${table}`);
          if (table === "contract_emails" && opts.failEmailInsert) {
            return Promise.resolve({ error: { message: opts.failEmailInsert } });
          }
          return Promise.resolve({ error: null });
        },
        update(payload: unknown) {
          return {
            eq(column: string, value: unknown) {
              updates.push({ table, payload, column, value });
              order.push(`update:${table}`);
              if (table === "contracts" && opts.failContractUpdate) {
                return Promise.resolve({ error: { message: opts.failContractUpdate } });
              }
              return Promise.resolve({ error: null });
            },
          };
        },
        select() {
          return {
            eq() {
              if (table === "equipment") {
                return Promise.resolve({ count: opts.equipmentCount ?? 2, error: null });
              }
              return {
                maybeSingle() {
                  if (table === "contracts") return Promise.resolve({ data: contract, error: null });
                  if (table === "clients") return Promise.resolve({ data: client, error: null });
                  return Promise.resolve({ data: null, error: null });
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient<Database>;

  return { supabase, inserts, updates, order };
}

function okBinary(): DocumentBinaryResult {
  return {
    ok: true,
    fieldSource: "Document.DocumentUrl",
    binary: {
      filename: "Contrato-Cliente.pdf",
      contentBase64: "JVBERi0xLjQ=",
      contentType: "application/pdf",
    },
  };
}

describe("sendContractEmailForContract (fluxo único de contratos)", () => {
  it("baixa anexo validado e chama somente o provider central com attachment", async () => {
    process.env.MICROSOFT_TENANT_ID = "t";
    process.env.MICROSOFT_CLIENT_ID = "c";
    process.env.MICROSOFT_CLIENT_SECRET = "s";
    process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
    const { supabase, inserts, updates } = makeSupabaseFake();
    const fetchBinary = vi.fn().mockResolvedValue(okBinary());
    const sendProvider = vi.fn(
      async (_input: ContractEmailInput): Promise<ContractEmailResult> => ({
        ok: true,
        provider: "microsoft_graph",
        status: 202,
        requestId: "req-1",
      }),
    );

    await sendContractEmailForContract({
      supabase,
      contractId: "contract-1",
      fetchBinary,
      sendProvider,
      poll: { maxAttempts: 3, initialDelayMs: 0, maxDelayMs: 0 },
    });

    expect(fetchBinary).toHaveBeenCalledWith(400, "Cliente Teste Ltda", {
      maxAttempts: 3,
      initialDelayMs: 0,
      maxDelayMs: 0,
    });
    expect(sendProvider).toHaveBeenCalledTimes(1);
    const sentInput = sendProvider.mock.calls[0]?.[0];
    expect(sentInput?.attachments).toHaveLength(1);
    expect(sentInput?.attachments[0]?.filename).toBe("Contrato-Cliente.pdf");
    expect(inserts.some((i) => i.table === "contract_emails" && (i.payload as { provider: string }).provider === "microsoft_graph")).toBe(true);
    expect(updates.some((u) => u.table === "contracts" && (u.payload as { status?: string }).status === "sent")).toBe(true);
  });

  it("não chama provider quando não há ploomes_document_id/anexo", async () => {
    process.env.MICROSOFT_TENANT_ID = "t";
    process.env.MICROSOFT_CLIENT_ID = "c";
    process.env.MICROSOFT_CLIENT_SECRET = "s";
    process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
    const { supabase, updates } = makeSupabaseFake({
      contract: {
        id: "contract-1",
        recipient_email: "cliente@exemplo.com",
        client_id: "client-1",
        ploomes_document_id: null,
      },
    });
    const fetchBinary = vi.fn();
    const sendProvider = vi.fn();

    const err = await sendContractEmailForContract({
      supabase,
      contractId: "contract-1",
      fetchBinary,
      sendProvider,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(ContractEmailFlowError);
    expect((err as ContractEmailFlowError).step).toBe("document_download");
    expect(fetchBinary).not.toHaveBeenCalled();
    expect(sendProvider).not.toHaveBeenCalled();
    expect(updates.some((u) => u.table === "contracts" && (u.payload as { error_step?: string }).error_step === "document_download")).toBe(true);
  });

  it("não chama provider quando o download validado falha", async () => {
    process.env.MICROSOFT_TENANT_ID = "t";
    process.env.MICROSOFT_CLIENT_ID = "c";
    process.env.MICROSOFT_CLIENT_SECRET = "s";
    process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
    const { supabase } = makeSupabaseFake();
    const fetchBinary = vi.fn().mockResolvedValue({
      ok: false,
      reason: "DocumentUrl/PDF real não ficou disponível após 2 tentativa(s).",
      fieldsSeen: ["Id"],
      attachmentFields: [],
    } satisfies DocumentBinaryResult);
    const sendProvider = vi.fn();

    await expect(
      sendContractEmailForContract({ supabase, contractId: "contract-1", fetchBinary, sendProvider }),
    ).rejects.toMatchObject({ step: "document_download" });
    expect(sendProvider).not.toHaveBeenCalled();
  });
});

describe("guardas de source dos fluxos de contrato", () => {
  it("geração inicial e retry não importam Resend nem chamam sendResendEmail", () => {
    const contracts = readFileSync("src/lib/contracts.functions.ts", "utf8");
    const retry = readFileSync("src/lib/retry.functions.ts", "utf8");
    for (const source of [contracts, retry]) {
      expect(source).not.toContain("./resend.server");
      expect(source).not.toContain("sendResendEmail");
      expect(source).toContain("sendContractEmailForContract");
    }
  });

  it("nenhum outro callsite grava contracts.status='sent'", () => {
    for (const file of [
      "src/lib/contracts.functions.ts",
      "src/lib/retry.functions.ts",
      "src/lib/contracts-list.functions.ts",
      "src/lib/contract-detail.functions.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/status:\s*["']sent["']/);
    }
  });

  it("email-provider não usa a coluna inexistente `recipient`", () => {
    const src = readFileSync("src/lib/email-provider.server.ts", "utf8");
    expect(src).not.toMatch(/recipient:\s/);
    expect(src).toContain("to_email");
  });
});

function okSend(status = 202) {
  return vi.fn(
    async (_input: ContractEmailInput): Promise<ContractEmailResult> =>
      ({
        ok: status === 202,
        provider: "microsoft_graph",
        status,
        requestId: "req-1",
      }) as unknown as ContractEmailResult,
  );
}

function envOk() {
  process.env.MICROSOFT_TENANT_ID = "t";
  process.env.MICROSOFT_CLIENT_ID = "c";
  process.env.MICROSOFT_CLIENT_SECRET = "s";
  process.env.MICROSOFT_SENDER_EMAIL = "faturamento@progressoprint.com.br";
}

describe("consistência sent (Etapa 2)", () => {
  it("grava to_email e sent_at, e o contrato usa o MESMO sent_at, após o e-mail", async () => {
    envOk();
    const { supabase, inserts, updates, order } = makeSupabaseFake();
    await sendContractEmailForContract({
      supabase,
      contractId: "contract-1",
      fetchBinary: vi.fn().mockResolvedValue(okBinary()),
      sendProvider: okSend(),
    });

    const emailRow = inserts.find((i) => i.table === "contract_emails")!.payload as Record<string, unknown>;
    expect(emailRow.to_email).toBe("cliente@exemplo.com");
    expect(emailRow).not.toHaveProperty("recipient");
    expect(emailRow.status).toBe("sent");
    expect(typeof emailRow.sent_at).toBe("string");
    expect(emailRow.provider_message_id).toBeUndefined();

    const contractRow = updates.find(
      (u) => u.table === "contracts" && (u.payload as { status?: string }).status === "sent",
    )!.payload as Record<string, unknown>;
    expect(contractRow.sent_at).toBe(emailRow.sent_at);
    expect(contractRow.error_step).toBeNull();

    expect(order.indexOf("insert:contract_emails")).toBeLessThan(order.indexOf("update:contracts"));
  });

  it("resposta diferente de 202 não é sucesso e não marca sent", async () => {
    envOk();
    const { supabase, updates } = makeSupabaseFake();
    await expect(
      sendContractEmailForContract({
        supabase,
        contractId: "contract-1",
        fetchBinary: vi.fn().mockResolvedValue(okBinary()),
        sendProvider: okSend(200),
      }),
    ).rejects.toBeInstanceOf(ContractEmailFlowError);
    expect(updates.some((u) => (u.payload as { status?: string }).status === "sent")).toBe(false);
  });

  it("falha no insert do e-mail impede o update sent do contrato e proíbe reenvio", async () => {
    envOk();
    const { supabase, updates } = makeSupabaseFake({ failEmailInsert: "rls denied" });
    const sendProvider = okSend();
    const err = await sendContractEmailForContract({
      supabase,
      contractId: "contract-1",
      fetchBinary: vi.fn().mockResolvedValue(okBinary()),
      sendProvider,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(ContractEmailPersistenceError);
    expect((err as ContractEmailPersistenceError).requiresManualReconciliation).toBe(true);
    expect(sendProvider).toHaveBeenCalledTimes(1);
    expect(updates.some((u) => (u.payload as { status?: string }).status === "sent")).toBe(false);
    expect(updates.some((u) => (u.payload as { status?: string }).status === "failed")).toBe(false);
  });

  it("falha no update do contrato após 202 não reenvia nem marca failed", async () => {
    envOk();
    const { supabase, updates } = makeSupabaseFake({ failContractUpdate: "deadlock" });
    const sendProvider = okSend();
    const err = await sendContractEmailForContract({
      supabase,
      contractId: "contract-1",
      fetchBinary: vi.fn().mockResolvedValue(okBinary()),
      sendProvider,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(ContractEmailPersistenceError);
    expect((err as ContractEmailPersistenceError).table).toBe("contracts");
    expect(sendProvider).toHaveBeenCalledTimes(1);
    expect(updates.some((u) => (u.payload as { status?: string }).status === "failed")).toBe(false);
  });
});