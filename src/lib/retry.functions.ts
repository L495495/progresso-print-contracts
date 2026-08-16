import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";
import type { Json } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { insertGenerationLog } from "./generation-log";

type Supa = SupabaseClient<Database>;

// Compartilhado por resendContractEmail e retryContractStep(step=email_send).
// Encaminha SEMPRE para o provider central de contrato (Microsoft Graph), que
// baixa/valida o anexo real e bloqueia envio sem PDF/DOCX. Nunca chama Resend.
async function runContractEmailSend(supabase: Supa, contractId: string): Promise<void> {
  const { sendContractEmailForContract } = await import("./email-provider.server");
  await sendContractEmailForContract({ supabase, contractId });
}

export const resendContractEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { contract_id: string }) => data)
  .handler(async ({ data, context }) => {
    await runContractEmailSend(context.supabase as unknown as Supa, data.contract_id);
    return { ok: true as const };
  });

// Retry genérico para um passo específico da geração.
export const retryContractStep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (data: {
      contract_id: string;
      step:
        | "ploomes_contact"
        | "deal_create"
        | "equipment_link"
        | "document_generate"
        | "email_send";
    }) => data,
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: contract } = await supabase
      .from("contracts")
      .select(
        "id,client_id,deal_id,recipient_email,ploomes_document_id,template_name",
      )
      .eq("id", data.contract_id)
      .maybeSingle();
    if (!contract) throw new Error("Contrato não encontrado.");

    const { data: client } = await supabase
      .from("clients")
      .select(
        "id,cnpj,razao_social,nome_fantasia,ploomes_contact_id,logradouro,numero,bairro,cep,email",
      )
      .eq("id", contract.client_id)
      .maybeSingle();
    if (!client) throw new Error("Cliente do contrato não encontrado.");

    const log = async (
      status: "success" | "error",
      message: string,
      detail?: Record<string, unknown>,
    ) => {
      await insertGenerationLog(
        supabase as unknown as Supa,
        {
          contract_id: contract.id,
          step: data.step,
          status,
          message,
          detail: (detail ?? null) as unknown as Json,
        },
        { critical: status === "error" },
      );
    };

    const fail = async (msg: string) => {
      await supabase
        .from("contracts")
        .update({ status: "failed", error_step: data.step, error_message: msg })
        .eq("id", contract.id);
      await log("error", `Retry falhou: ${msg}`);
      throw new Error(msg);
    };

    if (data.step === "email_send") {
      await runContractEmailSend(supabase as unknown as Supa, contract.id);
      return { ok: true as const };
    }

    const razao = client.razao_social ?? client.nome_fantasia ?? `Cliente ${client.cnpj}`;

    if (data.step === "ploomes_contact") {
      try {
        const { upsertContact } = await import("./ploomes.server");
        const c = await upsertContact({
          name: razao,
          cnpj: client.cnpj,
          email: client.email,
          street: [client.logradouro, client.numero].filter(Boolean).join(", ") || null,
          neighborhood: client.bairro,
          zip: client.cep,
        });
        await supabase
          .from("clients")
          .update({ ploomes_contact_id: c.Id })
          .eq("id", client.id);
        await supabase
          .from("contracts")
          .update({ status: "generating", error_step: null, error_message: null })
          .eq("id", contract.id);
        await log("success", "Contato Ploomes OK (retry)", { ploomes_contact_id: c.Id });
        return { ok: true as const };
      } catch (e) {
        return fail((e as Error).message);
      }
    }

    if (data.step === "deal_create") {
      if (!client.ploomes_contact_id) return fail("Contato Ploomes não vinculado.");
      try {
        const { createDeal } = await import("./ploomes.server");
        const deal = await createDeal({
          contactId: client.ploomes_contact_id,
          title: `Contrato de locação — ${razao}`,
        });
        let dealRowId = contract.deal_id;
        if (dealRowId) {
          await supabase
            .from("deals")
            .update({ ploomes_deal_id: deal.Id, status: "created" })
            .eq("id", dealRowId);
        } else {
          const { data: inserted, error } = await supabase
            .from("deals")
            .insert({
              client_id: client.id,
              created_by: userId,
              pipeline: "Contratos",
              ploomes_deal_id: deal.Id,
              status: "created",
              title: `Contrato - ${razao} - ${new Date().toLocaleDateString("pt-BR")}`,
            })
            .select("id")
            .single();
          if (error || !inserted) throw new Error(error?.message ?? "insert deal falhou");
          dealRowId = inserted.id;
          await supabase
            .from("contracts")
            .update({ deal_id: dealRowId })
            .eq("id", contract.id);
        }
        await supabase
          .from("contracts")
          .update({ status: "generating", error_step: null, error_message: null })
          .eq("id", contract.id);
        await log("success", "Deal criado (retry)", { ploomes_deal_id: deal.Id });
        return { ok: true as const };
      } catch (e) {
        return fail((e as Error).message);
      }
    }

    if (data.step === "equipment_link") {
      // Sem novos dados — apenas reafirma o estado atual
      const { count } = await supabase
        .from("equipment")
        .select("id", { count: "exact", head: true })
        .eq("contract_id", contract.id);
      if (!count) return fail("Nenhum equipamento cadastrado para o contrato.");
      await supabase
        .from("contracts")
        .update({ status: "generating", error_step: null, error_message: null })
        .eq("id", contract.id);
      await log("success", `${count} equipamento(s) confirmado(s)`);
      return { ok: true as const };
    }

    if (data.step === "document_generate") {
      if (!client.ploomes_contact_id) return fail("Contato Ploomes ausente.");
      const dealRow = contract.deal_id
        ? (
            await supabase
              .from("deals")
              .select("ploomes_deal_id")
              .eq("id", contract.deal_id)
              .maybeSingle()
          ).data
        : null;
      const ploomesDealId = dealRow?.ploomes_deal_id as number | null | undefined;
      if (!ploomesDealId) return fail("Deal Ploomes ausente.");
      try {
        const { generateDocumentFromTemplate } = await import("./ploomes.server");
        const { data: equipmentRows } = await supabase
          .from("equipment")
          .select("name,serial_number")
          .eq("contract_id", contract.id);
        const doc = await generateDocumentFromTemplate({
          dealId: ploomesDealId,
          contactId: client.ploomes_contact_id,
          title: `Contrato de locação — ${razao}`,
          equipment: (equipmentRows ?? []).map((e) => ({
            name: e.name,
            serial_number: e.serial_number,
          })),
        });
        await supabase
          .from("contracts")
          .update({
            ploomes_document_id: doc.Id,
            status: "generated",
            error_step: null,
            error_message: null,
          })
          .eq("id", contract.id);
        await log("success", "Documento gerado (retry)", {
          ploomes_document_id: doc.Id,
        });
        return { ok: true as const };
      } catch (e) {
        return fail((e as Error).message);
      }
    }

    throw new Error(`Passo desconhecido: ${data.step}`);
  });