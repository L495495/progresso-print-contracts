import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, AlertCircle, Loader2, ArrowLeft, Mail, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { ContractDetail } from "@/lib/contract-detail.functions";
import { resendContractEmail, retryContractStep } from "@/lib/retry.functions";
import { formatCnpj } from "@/lib/cnpj";

export const Route = createFileRoute("/_authenticated/contrato-confirmacao/$id")({
  head: () => ({
    meta: [
      { title: "Confirmação de contrato — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ConfirmacaoPage,
});

const stepLabels: Record<string, string> = {
  client_upsert: "Cliente sincronizado",
  ploomes_contact: "Contato no Ploomes",
  deal_create: "Deal criado",
  equipment_link: "Equipamentos vinculados",
  document_generate: "Documento gerado",
  email_send: "Email enviado",
};

async function fetchContractDetailClient(id: string): Promise<ContractDetail | null> {
  const { data: contractRaw, error: contractErr } = await supabase
    .from("contracts")
    .select(
      "id,status,error_step,error_message,recipient_email,template_name,created_at,client_id,deal_id",
    )
    .eq("id", id)
    .maybeSingle();

  if (contractErr) {
    throw new Error(`Erro ao buscar contrato: ${contractErr.message}`);
  }
  if (!contractRaw) return null;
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
      : Promise.resolve({ data: null, error: null }),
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

  const firstError = clientRes.error ?? dealRes.error ?? equipmentRes.error ?? logsRes.error;
  if (firstError) {
    throw new Error(`Erro ao carregar detalhes do contrato: ${firstError.message}`);
  }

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
}

function ConfirmacaoPage() {
  const { id } = Route.useParams();
  const resend = useServerFn(resendContractEmail);
  const retry = useServerFn(retryContractStep);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["contract-detail", id],
    queryFn: () => fetchContractDetailClient(id),
  });

  if (isLoading) {
    return (
      <div className="mx-auto flex max-w-3xl justify-center px-4 py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {(error as Error).message}
        </div>
        <Button asChild variant="link" className="mt-3 px-0">
          <Link to="/gerar-contrato">Voltar</Link>
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <p className="text-sm text-muted-foreground">Contrato não encontrado.</p>
        <Button asChild variant="link" className="px-0">
          <Link to="/gerar-contrato">Voltar</Link>
        </Button>
      </div>
    );
  }

  const { contract, client, deal, equipment, logs } = data;
  const failed = contract.status === "failed";
  const emailFailed = failed && contract.error_step === "email_send";
  const sent = contract.status === "sent";
  const failedStep = contract.error_step as
    | "ploomes_contact"
    | "deal_create"
    | "equipment_link"
    | "document_generate"
    | "email_send"
    | null;

  const handleResend = async () => {
    setBusy(true);
    try {
      await resend({ data: { contract_id: contract.id } });
      toast.success("Email reenviado.");
      qc.invalidateQueries({ queryKey: ["contract-detail", id] });
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao reenviar.");
    } finally {
      setBusy(false);
    }
  };

  const handleRetryStep = async () => {
    if (!failedStep) return;
    setBusy(true);
    try {
      await retry({ data: { contract_id: contract.id, step: failedStep } });
      toast.success("Passo executado com sucesso.");
      qc.invalidateQueries({ queryKey: ["contract-detail", id] });
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao repetir passo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:py-10">
      <Button asChild variant="ghost" size="sm" className="mb-4">
        <Link to="/gerar-contrato">
          <ArrowLeft className="mr-1 h-4 w-4" /> Novo contrato
        </Link>
      </Button>

      <div className="mb-6 flex items-center gap-3">
        {failed ? (
          <AlertCircle className="h-7 w-7 text-destructive" />
        ) : (
          <CheckCircle2 className="h-7 w-7 text-emerald-600" />
        )}
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {failed ? "Falha na geração" : "Contrato gerado"}
          </h1>
          <p className="text-sm text-muted-foreground">
            Status: <Badge variant={failed ? "destructive" : "default"}>{contract.status}</Badge>
            {failed && contract.error_step ? ` · passo: ${contract.error_step}` : ""}
          </p>
        </div>
      </div>

      {failed && contract.error_message && (
        <div className="mb-6 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {contract.error_message}
        </div>
      )}

      {(emailFailed || sent) && (
        <div className="mb-4">
          <Button onClick={handleResend} disabled={busy} variant={emailFailed ? "default" : "outline"}>
            <Mail className="mr-2 h-4 w-4" />
            {busy ? "Enviando…" : emailFailed ? "Tentar reenviar email" : "Reenviar email"}
          </Button>
        </div>
      )}

      {failed && failedStep && failedStep !== "email_send" && (
        <div className="mb-4">
          <Button onClick={handleRetryStep} disabled={busy}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {busy ? "Executando…" : `Repetir passo: ${stepLabels[failedStep] ?? failedStep}`}
          </Button>
        </div>
      )}

      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cliente</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {client ? (
              <>
                <div className="font-semibold">{client.razao_social}</div>
                {client.nome_fantasia && (
                  <div className="text-muted-foreground">{client.nome_fantasia}</div>
                )}
                <div className="text-muted-foreground">CNPJ {formatCnpj(client.cnpj)}</div>
                {client.ploomes_contact_id && (
                  <div className="text-xs text-muted-foreground">
                    Ploomes contact #{client.ploomes_contact_id}
                  </div>
                )}
              </>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Deal</CardTitle>
            <CardDescription>Pipeline {deal?.pipeline ?? "—"}</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {deal?.ploomes_deal_id ? (
              <>Deal Ploomes #{deal.ploomes_deal_id}</>
            ) : (
              <span className="text-muted-foreground">Ainda não criado</span>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Equipamentos</CardTitle>
          </CardHeader>
          <CardContent>
            {equipment.length === 0 ? (
              <span className="text-sm text-muted-foreground">Nenhum</span>
            ) : (
              <ul className="space-y-1 text-sm">
                {equipment.map((e) => (
                  <li key={e.id} className="flex justify-between border-b py-1 last:border-0">
                    <span>{e.name}</span>
                    <span className="text-muted-foreground">{e.serial_number}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Linha do tempo</CardTitle>
            <CardDescription>Enviado para {contract.recipient_email}</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-2 text-sm">
              {logs.map((l) => (
                <li key={l.id} className="flex items-start gap-2">
                  <span
                    className={
                      l.status === "success"
                        ? "mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                        : l.status === "error"
                          ? "mt-1 h-2 w-2 shrink-0 rounded-full bg-destructive"
                          : "mt-1 h-2 w-2 shrink-0 rounded-full bg-muted-foreground"
                    }
                  />
                  <div className="flex-1">
                    <div className="font-medium">{stepLabels[l.step] ?? l.step}</div>
                    {l.message && (
                      <div className="text-xs text-muted-foreground">{l.message}</div>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {new Date(l.created_at).toLocaleTimeString("pt-BR")}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}