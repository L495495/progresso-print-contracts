import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";

export type ContractListItem = {
  id: string;
  status: string;
  error_step: string | null;
  recipient_email: string;
  created_at: string;
  client: { razao_social: string; cnpj: string } | null;
  created_by_name: string | null;
};

export const listMyContracts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ContractListItem[]> => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("contracts")
      .select(
        "id,status,error_step,recipient_email,created_at,client:clients(razao_social,cnpj)",
      )
      .eq("created_by", userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((c: any) => ({
      id: c.id,
      status: c.status,
      error_step: c.error_step,
      recipient_email: c.recipient_email,
      created_at: c.created_at,
      client: c.client ?? null,
      created_by_name: null,
    }));
  });

export const listAllContracts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ContractListItem[]> => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await context.supabase.rpc("is_admin", { _uid: userId });
    if (!isAdmin) throw new Error("Acesso restrito a administradores.");

    const { data, error } = await supabase
      .from("contracts")
      .select(
        "id,status,error_step,recipient_email,created_at,created_by,client:clients(razao_social,cnpj)",
      )
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const ids = Array.from(new Set((data ?? []).map((c: any) => c.created_by).filter(Boolean)));
    let names = new Map<string, string>();
    if (ids.length) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id,full_name,email")
        .in("id", ids);
      for (const p of profs ?? []) names.set(p.id, p.full_name || p.email);
    }

    return (data ?? []).map((c: any) => ({
      id: c.id,
      status: c.status,
      error_step: c.error_step,
      recipient_email: c.recipient_email,
      created_at: c.created_at,
      client: c.client ?? null,
      created_by_name: names.get(c.created_by) ?? null,
    }));
  });