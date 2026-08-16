import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";
import { isValidCnpj, onlyDigits } from "./cnpj";
import type { Database, Json } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  insertGenerationLog,
  type GenerationLogStatus,
} from "./generation-log";

export type EquipmentInput = { name: string; serial_number: string };

export type GenerateContractInput = {
  cnpj: string;
  recipient_email: string;
  receita: {
    razao_social: string | null;
    nome_fantasia: string | null;
    logradouro: string | null;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    municipio: string | null;
    uf: string | null;
    cep: string | null;
    email: string | null;
    telefone: string | null;
    situacao_cadastral: string | null;
  };
  equipment: EquipmentInput[];
};

export type GenerateContractResult =
  | { ok: true; contract_id: string }
  | { ok: false; contract_id?: string; error_step: string; error: string };

type LogStatus = GenerationLogStatus;

export const generateContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: GenerateContractInput) => data)
  .handler(async ({ data, context }): Promise<GenerateContractResult> => {
    const { supabase, userId } = context;
    const cnpj = onlyDigits(data.cnpj);

    if (!isValidCnpj(cnpj)) {
      return { ok: false, error_step: "validate", error: "CNPJ inválido." };
    }
    if (!data.recipient_email || !data.recipient_email.includes("@")) {
      return { ok: false, error_step: "validate", error: "Email inválido." };
    }
    const equipment = data.equipment.filter(
      (e) => e.name.trim() && e.serial_number.trim(),
    );
    if (equipment.length === 0) {
      return {
        ok: false,
        error_step: "validate",
        error: "Informe ao menos um equipamento com nome e número de série.",
      };
    }

    const razao =
      data.receita.razao_social ?? data.receita.nome_fantasia ?? `Cliente ${cnpj}`;

    // 1) Upsert cliente por CNPJ
    let clientId: string;
    {
      const { data: existing } = await supabase
        .from("clients")
        .select("id")
        .eq("cnpj", cnpj)
        .maybeSingle();

      const clientPayload = {
        cnpj,
        razao_social: razao,
        nome_fantasia: data.receita.nome_fantasia,
        email: data.recipient_email,
        logradouro: data.receita.logradouro,
        numero: data.receita.numero,
        complemento: data.receita.complemento,
        bairro: data.receita.bairro,
        municipio: data.receita.municipio,
        uf: data.receita.uf,
        cep: data.receita.cep,
        raw_receita: data.receita as unknown as Json,
      };

      if (existing) {
        clientId = existing.id;
        const { error } = await supabase
          .from("clients")
          .update(clientPayload)
          .eq("id", clientId);
        if (error) {
          return {
            ok: false,
            error_step: "client_upsert",
            error: `Erro ao atualizar cliente: ${error.message}`,
          };
        }
      } else {
        const { data: inserted, error } = await supabase
          .from("clients")
          .insert({ ...clientPayload, created_by: userId })
          .select("id")
          .single();
        if (error || !inserted) {
          return {
            ok: false,
            error_step: "client_upsert",
            error: `Erro ao criar cliente: ${error?.message ?? "desconhecido"}`,
          };
        }
        clientId = inserted.id;
      }
    }

    // 2) Cria contrato (status=generating)
    const { data: contract, error: contractErr } = await supabase
      .from("contracts")
      .insert({
        client_id: clientId,
        created_by: userId,
        recipient_email: data.recipient_email,
        status: "generating",
        template_name: "template_locacao_padrao",
      })
      .select("id")
      .single();

    if (contractErr || !contract) {
      return {
        ok: false,
        error_step: "contract_create",
        error: `Erro ao criar contrato: ${contractErr?.message ?? "desconhecido"}`,
      };
    }
    const contractId = contract.id;

    const log = async (
      step: string,
      status: LogStatus,
      message?: string,
      detail?: Record<string, unknown>,
    ) => {
      await insertGenerationLog(
        supabase as unknown as SupabaseClient<Database>,
        {
          contract_id: contractId,
          step,
          status,
          message: message ?? null,
          detail: (detail ?? null) as unknown as Json,
        },
        // A trilha de erro é crítica: se nem o log de falha persistir,
        // o problema precisa aparecer em vez de ser engolido.
        { critical: status === "error" },
      );
    };

    await log("client_upsert", "success", "Cliente sincronizado no banco", {
      client_id: clientId,
    });

    const fail = async (step: string, err: string) => {
      // Persistir o estado do contrato ANTES do log: se o log crítico falhar,
      // o contrato já está corretamente marcado como failed.
      await supabase
        .from("contracts")
        .update({ status: "failed", error_step: step, error_message: err })
        .eq("id", contractId);
      await log(step, "error", err);
      return {
        ok: false as const,
        contract_id: contractId,
        error_step: step,
        error: err,
      };
    };

    // 3) Ploomes: contato + deal
    const { upsertContact, createDeal } = await import("./ploomes.server");
    let ploomesContactId: number;
    try {
      const contact = await upsertContact({
        name: razao,
        cnpj,
        email: data.recipient_email,
        street: [data.receita.logradouro, data.receita.numero]
          .filter(Boolean)
          .join(", ") || null,
        neighborhood: data.receita.bairro,
        zip: data.receita.cep,
      });
      ploomesContactId = contact.Id;
      await supabase
        .from("clients")
        .update({ ploomes_contact_id: ploomesContactId })
        .eq("id", clientId);
      await log("ploomes_contact", "success", "Contato Ploomes OK", {
        ploomes_contact_id: ploomesContactId,
      });
    } catch (e) {
      return fail("ploomes_contact", (e as Error).message);
    }

    let dealId: string;
    try {
      const deal = await createDeal({
        contactId: ploomesContactId,
        title: `Contrato de locação — ${razao}`,
      });
      const { data: dealRow, error: dealErr } = await supabase
        .from("deals")
        .insert({
          client_id: clientId,
          created_by: userId,
          pipeline: "Contratos",
          ploomes_deal_id: deal.Id,
          status: "created",
          title: `Contrato - ${razao} - ${new Date().toLocaleDateString("pt-BR")}`,
        })
        .select("id")
        .single();
      if (dealErr || !dealRow) throw new Error(dealErr?.message ?? "insert deal falhou");
      dealId = dealRow.id;
      await supabase.from("contracts").update({ deal_id: dealId }).eq("id", contractId);
      await log("deal_create", "success", "Deal criado", {
        ploomes_deal_id: deal.Id,
      });
    } catch (e) {
      return fail("deal_create", (e as Error).message);
    }

    // 4) Equipamentos
    try {
      const rows = equipment.map((e) => ({
        contract_id: contractId,
        name: e.name.trim(),
        serial_number: e.serial_number.trim(),
      }));
      const { error } = await supabase.from("equipment").insert(rows);
      if (error) throw new Error(error.message);
      await log("equipment_link", "success", `${rows.length} equipamento(s) vinculado(s)`);
    } catch (e) {
      return fail("equipment_link", (e as Error).message);
    }

    // 5) Gerar documento no Ploomes
    const { data: dealRow } = await supabase
      .from("deals")
      .select("ploomes_deal_id")
      .eq("id", dealId)
      .maybeSingle();
    const ploomesDealNumericId = dealRow?.ploomes_deal_id as number | null;
    try {
      const { generatePloomesDocument } = await import("./ploomes.server");
      if (!ploomesDealNumericId) throw new Error("Deal Ploomes sem Id numérico.");
      const docId = await generatePloomesDocument(
        ploomesDealNumericId,
        ploomesContactId,
        equipment.map((e) => ({
          name: e.name.trim(),
          serial_number: e.serial_number.trim(),
        })),
      );
      await supabase
        .from("contracts")
        .update({
          ploomes_document_id: docId,
          status: "generated",
          generated_at: new Date().toISOString(),
        })
        .eq("id", contractId);
      await log("document_generate", "success", "Documento gerado no Ploomes", {
        ploomes_document_id: docId,
      });
    } catch (e) {
      return fail("document_generate", (e as Error).message);
    }

    // 6) Enviar email via provider único (Microsoft Graph).
    // Regra central: sem PDF/DOCX real validado → não chama Graph e falha em document_download.
    const { sendContractEmailForContract, ContractEmailFlowError } = await import(
      "./email-provider.server"
    );
    try {
      await sendContractEmailForContract({
        supabase: supabase as unknown as SupabaseClient<Database>,
        contractId,
      });
    } catch (e) {
      if (e instanceof ContractEmailFlowError) {
        return { ok: true, contract_id: contractId };
      }
      return fail("email_send", (e as Error).message);
    }

    return { ok: true, contract_id: contractId };
  });