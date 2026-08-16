// Central selection + env validation for contract email delivery.
// Active provider is Microsoft Graph. Resend remains on disk only for an
// explicit future rollback and is never selected/called from contract flows.
//
// Rules enforced here for EVERY contract email callsite:
//  - If no valid PDF/DOCX attachment is present, DO NOT call Graph.
//    Mark contract/email failed with error_step = "document_download".
//  - No silent fallback to Resend.

import {
  loadGraphEnv,
  sendGraphEmail,
  type GraphAttachment,
  type GraphSendResult,
  GraphEnvError,
} from "./graph.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import type { DocumentBinaryResult } from "./ploomes.server";
import { insertGenerationLog } from "./generation-log";

export type ContractEmailProvider = "microsoft_graph";

export const ACTIVE_CONTRACT_EMAIL_PROVIDER: ContractEmailProvider = "microsoft_graph";

export const CONTRACT_EMAIL_REPLY_TO = "faturamento@progressoprint.com.br";
const INTERNAL_DOMAIN = "progressoprint.com.br";

export type ContractEmailAttachment = GraphAttachment;

export type ContractEmailInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments: ContractEmailAttachment[]; // required by policy
};

export type ContractEmailResult = GraphSendResult;

type ContractEmailSupabase = SupabaseClient<Database>;

export class ContractEmailFlowError extends Error {
  readonly step: "document_download" | "email_send";
  constructor(step: "document_download" | "email_send", message: string) {
    super(message);
    this.name = "ContractEmailFlowError";
    this.step = step;
  }
}

/**
 * Graph já retornou 202 (e-mail ACEITO/enviado) mas a persistência posterior
 * falhou. NUNCA reenviar automaticamente: o destinatário já recebeu.
 * Exige reconciliação manual.
 */
export class ContractEmailPersistenceError extends Error {
  readonly step = "post_send_persistence" as const;
  readonly requiresManualReconciliation = true;
  readonly contractId: string;
  readonly table: "contract_emails" | "contracts";
  constructor(params: { contractId: string; table: "contract_emails" | "contracts"; cause: string }) {
    super(
      `E-mail ACEITO pelo Microsoft Graph (202), mas falhou a gravação em ${params.table} ` +
        `(contrato ${params.contractId}): ${params.cause}. ` +
        `Reenvio automático PROIBIDO — reconciliação manual necessária.`,
    );
    this.name = "ContractEmailPersistenceError";
    this.contractId = params.contractId;
    this.table = params.table;
  }
}

type FetchBinaryFn = (
  documentId: number,
  clientName: string,
  options?: { maxAttempts?: number; initialDelayMs?: number; maxDelayMs?: number },
) => Promise<DocumentBinaryResult>;

type SendProviderFn = (input: ContractEmailInput) => Promise<ContractEmailResult>;

export type SendContractEmailForContractOptions = {
  supabase: ContractEmailSupabase;
  contractId: string;
  fetchBinary?: FetchBinaryFn;
  sendProvider?: SendProviderFn;
  poll?: { maxAttempts?: number; initialDelayMs?: number; maxDelayMs?: number };
};

export function assertContractEmailEnv(): { ok: true } | { ok: false; missing: string[] } {
  try {
    loadGraphEnv();
    return { ok: true };
  } catch (e) {
    if (e instanceof GraphEnvError) return { ok: false, missing: e.missing };
    throw e;
  }
}

export async function sendContractEmail(input: ContractEmailInput): Promise<ContractEmailResult> {
  if (!input.attachments || input.attachments.length === 0) {
    // Defensive — orchestration must have already blocked this path.
    throw new Error(
      "sendContractEmail chamado sem anexo. Envio bloqueado por política (document_download).",
    );
  }
  return sendGraphEmail({
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    replyTo: CONTRACT_EMAIL_REPLY_TO,
    attachments: input.attachments,
  });
}

export function buildContractSubject(params: {
  razaoSocial: string;
  recipientEmail: string;
}): string {
  const base = `Contrato de locação disponível | ${params.razaoSocial}`;
  const recipientDomain = params.recipientEmail.split("@")[1]?.toLowerCase() ?? "";
  const clientLooksInternal = params.razaoSocial
    .toLowerCase()
    .includes("progresso print");
  if (recipientDomain === INTERNAL_DOMAIN && !clientLooksInternal) {
    return `[TESTE] ${base}`;
  }
  return base;
}

export function buildContractEmailText(params: {
  razaoSocial: string;
  equipmentCount: number;
}): string {
  return [
    `Prezado(a) cliente ${params.razaoSocial},`,
    ``,
    `Seu Contrato de Locação de Equipamentos foi gerado e está disponível em nosso CRM (Ploomes), contemplando ${params.equipmentCount} equipamento(s).`,
    ``,
    `Nossa equipe entrará em contato para os próximos passos de assinatura.`,
    ``,
    `Reforma Tributária — LC 214/2025: o contrato assinado é necessário para o correto aproveitamento de créditos fiscais previstos na nova legislação.`,
    ``,
    `Atenciosamente,`,
    `Progresso Print`,
    CONTRACT_EMAIL_REPLY_TO,
  ].join("\n");
}

export function buildContractEmailHtml(params: {
  razaoSocial: string;
  equipmentCount: number;
}): string {
  const { razaoSocial, equipmentCount } = params;
  const cliente = escapeHtml(razaoSocial);
  const preheader =
    "Seu contrato de locação de equipamentos foi gerado e está disponível para próximos passos.";
  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>Contrato de locação disponível</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f5f7;">
    <div style="display:none;font-size:1px;color:#f4f5f7;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f5f7;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:8px;font-family:Arial,Helvetica,sans-serif;color:#111827;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #e5e7eb;background-color:#0f172a;border-top-left-radius:8px;border-top-right-radius:8px;">
                <div style="font-size:18px;font-weight:bold;color:#ffffff;letter-spacing:0.3px;">Progresso Print</div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">Locação de equipamentos de impressão</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#111827;">Contrato de locação disponível</h1>
                <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#374151;">
                  Prezado(a) cliente <strong>${cliente}</strong>,
                </p>
                <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#374151;">
                  Informamos que seu <strong>Contrato de Locação de Equipamentos</strong> foi gerado e está registrado em nosso CRM.
                </p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;border:1px solid #e5e7eb;border-radius:6px;">
                  <tr>
                    <td style="padding:12px 16px;font-size:13px;color:#6b7280;border-bottom:1px solid #e5e7eb;">Cliente</td>
                    <td style="padding:12px 16px;font-size:13px;color:#111827;border-bottom:1px solid #e5e7eb;text-align:right;">${cliente}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 16px;font-size:13px;color:#6b7280;">Equipamentos</td>
                    <td style="padding:12px 16px;font-size:13px;color:#111827;text-align:right;">${equipmentCount}</td>
                  </tr>
                </table>
                <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#374151;">
                  Nossa equipe entrará em contato para conduzir os próximos passos de assinatura.
                </p>
                <div style="margin:20px 0;padding:14px 16px;background-color:#f9fafb;border-left:3px solid #0f172a;font-size:13px;line-height:1.6;color:#374151;">
                  <strong>Reforma Tributária — LC 214/2025:</strong> o contrato assinado é necessário para o correto aproveitamento de créditos fiscais previstos na nova legislação.
                </div>
                <p style="margin:24px 0 0 0;font-size:14px;line-height:1.6;color:#374151;">
                  Atenciosamente,<br />
                  <strong>Progresso Print</strong><br />
                  <a href="mailto:${CONTRACT_EMAIL_REPLY_TO}" style="color:#0f172a;text-decoration:underline;">${CONTRACT_EMAIL_REPLY_TO}</a>
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;background-color:#fafafa;border-bottom-left-radius:8px;border-bottom-right-radius:8px;">
                Esta mensagem foi enviada por Progresso Print. Em caso de dúvidas, responda diretamente a este e-mail.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendContractEmailForContract({
  supabase,
  contractId,
  fetchBinary,
  sendProvider = sendContractEmail,
  poll,
}: SendContractEmailForContractOptions): Promise<ContractEmailResult> {
  const { data: contract, error } = await supabase
    .from("contracts")
    .select("id,recipient_email,client_id,ploomes_document_id")
    .eq("id", contractId)
    .maybeSingle();
  if (error || !contract) throw new Error("Contrato não encontrado.");

  const { data: client } = await supabase
    .from("clients")
    .select("razao_social")
    .eq("id", contract.client_id)
    .maybeSingle();
  const razao = client?.razao_social ?? "Cliente";

  const { count: equipmentCount } = await supabase
    .from("equipment")
    .select("id", { count: "exact", head: true })
    .eq("contract_id", contract.id);

  const subject = buildContractSubject({
    razaoSocial: razao,
    recipientEmail: contract.recipient_email,
  });

  // Colunas REAIS de public.contract_emails: contract_id, to_email, subject,
  // body_snapshot, provider, status, provider_message_id, error_message,
  // sent_at, created_at, body, message_id. NÃO existe `recipient`.
  const insertEmail = async (params: {
    status: "sent" | "failed";
    errorMessage?: string | null;
    sentAt?: string | null;
    bodySnapshot?: string | null;
  }): Promise<{ error: string | null }> => {
    const { error } = await supabase.from("contract_emails").insert({
      contract_id: contract.id,
      provider: ACTIVE_CONTRACT_EMAIL_PROVIDER,
      to_email: contract.recipient_email,
      subject,
      status: params.status,
      body_snapshot: params.bodySnapshot ?? null,
      error_message: params.errorMessage ?? null,
      sent_at: params.sentAt ?? null,
      // provider_message_id fica nulo: Graph 202 não devolve message id.
    } as never);
    return { error: error ? error.message : null };
  };

  const log = async (
    step: "document_download" | "email_send",
    status: "success" | "error",
    message: string,
    detail?: Record<string, unknown>,
  ) => {
    await insertGenerationLog(
      supabase,
      {
        contract_id: contract.id,
        step,
        status,
        message,
        detail: (detail ?? null) as unknown as Json,
      },
      { critical: false },
    );
  };

  const fail = async (step: "document_download" | "email_send", msg: string): Promise<never> => {
    const emailWrite = await insertEmail({ status: "failed", errorMessage: msg });
    const { error: contractError } = await supabase
      .from("contracts")
      .update({ status: "failed", error_step: step, error_message: msg })
      .eq("id", contract.id);
    await log(step, "error", msg, {
      email_row_write_error: emailWrite.error,
      contract_update_error: contractError?.message ?? null,
    });
    throw new ContractEmailFlowError(step, msg);
  };

  const envCheck = assertContractEmailEnv();
  if (!envCheck.ok) {
    return await fail(
      "email_send",
      `Microsoft Graph não configurado. Variáveis ausentes: ${envCheck.missing.join(", ")}`,
    );
  }

  const documentId = contract.ploomes_document_id as number | null;
  if (typeof documentId !== "number") {
    return await fail("document_download", "ploomes_document_id ausente — sem anexo real para enviar.");
  }
  const validDocumentId = documentId;

  const loadBinary = fetchBinary ?? (await import("./ploomes.server")).fetchPloomesDocumentBinary;
  const bin = await loadBinary(validDocumentId, razao, {
    maxAttempts: poll?.maxAttempts ?? 6,
    initialDelayMs: poll?.initialDelayMs ?? 1_000,
    maxDelayMs: poll?.maxDelayMs ?? 8_000,
  });

  if (!bin.ok) {
    const emailWrite = await insertEmail({ status: "failed", errorMessage: bin.reason });
    const { error: contractError } = await supabase
      .from("contracts")
      .update({
        status: "failed",
        error_step: "document_download",
        error_message: bin.reason,
      })
      .eq("id", contract.id);
    await log("document_download", "error", bin.reason, {
      fields_seen: bin.fieldsSeen,
      attachment_fields: bin.attachmentFields,
      document_snapshot: bin.documentSnapshot,
      attachment_snapshot: bin.attachmentSnapshot,
      email_row_write_error: emailWrite.error,
      contract_update_error: contractError?.message ?? null,
    });
    throw new ContractEmailFlowError("document_download", bin.reason);
  }

  await log(
    "document_download",
    "success",
    `Anexo obtido via ${bin.fieldSource} (${bin.binary.filename})`,
    { field_source: bin.fieldSource, filename: bin.binary.filename },
  );

  const html = buildContractEmailHtml({ razaoSocial: razao, equipmentCount: equipmentCount ?? 0 });
  const text = buildContractEmailText({ razaoSocial: razao, equipmentCount: equipmentCount ?? 0 });

  let sent: ContractEmailResult;
  try {
    sent = await sendProvider({
      to: contract.recipient_email,
      subject,
      html,
      text,
      attachments: [
        {
          filename: bin.binary.filename,
          contentBase64: bin.binary.contentBase64,
          contentType: bin.binary.contentType,
        },
      ],
    });
  } catch (e) {
    // Falha ANTES de qualquer confirmação: fluxo failed normal.
    return await fail("email_send", (e as Error).message);
  }

  if (!sent?.ok || sent.status !== 202) {
    return await fail(
      "email_send",
      `Microsoft Graph não confirmou 202 (status ${sent?.status ?? "n/d"}).`,
    );
  }

  // ---- A partir daqui o e-mail JÁ FOI ACEITO. Nunca reenviar, nunca failed. ----
  const sentAt = new Date().toISOString();

  const emailWrite = await insertEmail({ status: "sent", sentAt, bodySnapshot: text });
  if (emailWrite.error) {
    await log(
      "email_send",
      "error",
      "Graph confirmou 202, mas o registro em contract_emails falhou. Reconciliação manual necessária; reenvio automático proibido.",
      {
        provider: ACTIVE_CONTRACT_EMAIL_PROVIDER,
        request_id: sent.requestId,
        graph_status: sent.status,
        sent_at: sentAt,
        persistence_table: "contract_emails",
        db_error: emailWrite.error,
        requires_manual_reconciliation: true,
      },
    );
    throw new ContractEmailPersistenceError({
      contractId: contract.id,
      table: "contract_emails",
      cause: emailWrite.error,
    });
  }

  const { error: contractError } = await supabase
    .from("contracts")
    .update({
      status: "sent",
      sent_at: sentAt,
      error_step: null,
      error_message: null,
    } as never)
    .eq("id", contract.id);
  if (contractError) {
    await log(
      "email_send",
      "error",
      "Graph confirmou 202 e contract_emails foi gravado, mas o update de contracts falhou. Reconciliação manual necessária; reenvio automático proibido.",
      {
        provider: ACTIVE_CONTRACT_EMAIL_PROVIDER,
        request_id: sent.requestId,
        graph_status: sent.status,
        sent_at: sentAt,
        persistence_table: "contracts",
        db_error: contractError.message,
        requires_manual_reconciliation: true,
      },
    );
    throw new ContractEmailPersistenceError({
      contractId: contract.id,
      table: "contracts",
      cause: contractError.message,
    });
  }

  await log(
    "email_send",
    "success",
    `Envio aceito por Microsoft Graph (202) · request_id ${sent.requestId ?? "n/d"}`,
    {
      provider: ACTIVE_CONTRACT_EMAIL_PROVIDER,
      request_id: sent.requestId,
      sent_at: sentAt,
    },
  );
  return sent;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}