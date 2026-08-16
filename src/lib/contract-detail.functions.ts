import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";

export type ContractDetail = {
  contract: {
    id: string;
    status: string;
    error_step: string | null;
    error_message: string | null;
    recipient_email: string;
    template_name: string;
    created_at: string;
  };
  client: {
    razao_social: string;
    nome_fantasia: string | null;
    cnpj: string;
    ploomes_contact_id: number | null;
  } | null;
  deal: { ploomes_deal_id: number | null; pipeline: string } | null;
  equipment: { id: string; name: string; serial_number: string }[];
  logs: {
    id: string;
    step: string;
    status: string;
    message: string | null;
    created_at: string;
  }[];
};

export const getContractDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data, context }): Promise<ContractDetail | null> => {
    const { supabase, userId } = context;
    // Bypass RLS apenas na query do contrato — server functions rodam em
    // Node.js sem sessão do browser e a policy de SELECT em contracts
    // depende de auth.uid(). O restante segue com o cliente autenticado.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: contractRaw, error: contractErr } = await supabaseAdmin
      .from("contracts")
      .select(
        "id,status,error_step,error_message,recipient_email,template_name,created_at,client_id,deal_id",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (contractErr) {
      console.error("[getContractDetail] select error", {
        id: data.id,
        userId,
        error: contractErr,
      });
      throw new Error(`Erro ao buscar contrato: ${contractErr.message}`);
    }
    if (!contractRaw) {
      // Diagnóstico: o row pode não existir ou estar oculto por RLS.
      // Contamos quantos contratos o usuário consegue ver no total —
      // se o total > 0 mas este id não aparece, é RLS/id divergente.
      const { count: visibleCount, error: countErr } = await supabase
        .from("contracts")
        .select("id", { count: "exact", head: true });
      console.warn("[getContractDetail] contract not returned", {
        id: data.id,
        userId,
        visibleCount,
        countErr: countErr?.message ?? null,
      });
      throw new Error(
        `Contrato ${data.id} não encontrado (visíveis para o usuário: ${
          visibleCount ?? "?"
        }). Se o registro existe, verifique se seu perfil está ativo e as políticas RLS de SELECT em contracts.`,
      );
    }
    const contract = contractRaw as unknown as {
      id: string;
      status: string;
      error_step: string | null;
      error_message: string | null;
      recipient_email: string;
      template_name: string;
      created_at: string;
      client_id: string;
      deal_id: string | null;
    };

    const [clientRes, dealRes, equipmentRes, logsRes] = await Promise.all([
      supabase
        .from("clients")
        .select("razao_social,nome_fantasia,cnpj,ploomes_contact_id")
        .eq("id", contract.client_id)
        .maybeSingle(),
      contract.deal_id
        ? supabase
            .from("deals")
            .select("ploomes_deal_id,pipeline")
            .eq("id", contract.deal_id)
            .maybeSingle()
        : Promise.resolve({ data: null as { ploomes_deal_id: number | null; pipeline: string } | null }),
      supabase
        .from("equipment")
        .select("id,name,serial_number")
        .eq("contract_id", contract.id)
        .order("created_at"),
      supabase
        .from("generation_logs")
        .select("id,step,status,message,created_at")
        .eq("contract_id", contract.id)
        .order("created_at"),
    ]);

    return {
      contract: {
        id: contract.id,
        status: contract.status,
        error_step: contract.error_step,
        error_message: contract.error_message,
        recipient_email: contract.recipient_email,
        template_name: contract.template_name,
        created_at: contract.created_at,
      },
      client: clientRes.data ?? null,
      deal: dealRes.data ?? null,
      equipment: equipmentRes.data ?? [],
      logs: logsRes.data ?? [],
    };
  });