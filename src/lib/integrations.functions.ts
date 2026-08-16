import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";

export type IntegrationName = "ploomes" | "resend" | "brasilapi";
export type IntegrationStatus = {
  name: IntegrationName;
  label: string;
  ok: boolean;
  message: string;
  last_checked_at: string;
};

async function assertAdmin(context: any) {
  const { data: isAdmin } = await context.supabase.rpc("is_admin", {
    _uid: context.userId,
  });
  if (!isAdmin) throw new Error("Acesso restrito a administradores.");
}

async function testPloomes(): Promise<{ ok: boolean; message: string }> {
  const key = process.env.PLOOMES_USER_KEY;
  if (!key) return { ok: false, message: "PLOOMES_USER_KEY não configurada." };
  try {
    const res = await fetch("https://public-api2.ploomes.com/Self", {
      headers: { "User-Key": key },
    });
    if (!res.ok) return { ok: false, message: `Ploomes ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { ok: true, message: "Conexão com Ploomes OK." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

async function testResend(): Promise<{ ok: boolean; message: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, message: "RESEND_API_KEY não configurada." };
  try {
    const res = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return { ok: false, message: `Resend ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { ok: true, message: "Chave Resend válida." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

async function testBrasilApi(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch("https://brasilapi.com.br/api/cnpj/v1/00000000000191");
    if (!res.ok) return { ok: false, message: `BrasilAPI ${res.status}` };
    return { ok: true, message: "BrasilAPI acessível." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

const RUNNERS: Record<IntegrationName, { label: string; run: () => Promise<{ ok: boolean; message: string }> }> = {
  ploomes: { label: "Ploomes CRM", run: testPloomes },
  resend: { label: "Resend (Email)", run: testResend },
  brasilapi: { label: "BrasilAPI (CNPJ)", run: testBrasilApi },
};

async function persist(context: any, name: IntegrationName, ok: boolean, message: string) {
  const now = new Date().toISOString();
  await context.supabase
    .from("integration_credentials")
    .upsert(
      {
        service: name,
        status: ok ? "ok" : "error",
        last_error: ok ? null : message,
        last_tested_at: now,
        metadata: { message },
      },
      { onConflict: "service" },
    );
}

export const listIntegrations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<IntegrationStatus[]> => {
    await assertAdmin(context);
    const { data } = await context.supabase
      .from("integration_credentials")
      .select("service,status,last_error,last_tested_at,metadata");
    const map = new Map<string, any>((data ?? []).map((r: any) => [r.service, r]));
    return (Object.keys(RUNNERS) as IntegrationName[]).map((n) => {
      const row = map.get(n);
      return {
        name: n,
        label: RUNNERS[n].label,
        ok: row?.status === "ok",
        message: row?.metadata?.message ?? row?.last_error ?? "Ainda não testado.",
        last_checked_at: row?.last_tested_at ?? "",
      };
    });
  });

export const testIntegration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { name: IntegrationName }) => data)
  .handler(async ({ data, context }): Promise<IntegrationStatus> => {
    await assertAdmin(context);
    const runner = RUNNERS[data.name];
    if (!runner) throw new Error("Integração desconhecida.");
    const res = await runner.run();
    await persist(context, data.name, res.ok, res.message);
    return {
      name: data.name,
      label: runner.label,
      ok: res.ok,
      message: res.message,
      last_checked_at: new Date().toISOString(),
    };
  });