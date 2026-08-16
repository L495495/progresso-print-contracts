import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, XCircle, HelpCircle, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  listIntegrations,
  testIntegration,
  type IntegrationName,
  type IntegrationStatus,
} from "@/lib/integrations.functions";

export const Route = createFileRoute("/_authenticated/admin/integracoes")({
  head: () => ({
    meta: [
      { title: "Integrações — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const list = useServerFn(listIntegrations);
  const { data, isLoading, error } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => list(),
  });
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Integrações</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Verifique se Ploomes, Resend e BrasilAPI estão respondendo.
      </p>
      {error && (
        <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error.message}
        </div>
      )}
      <div className="grid gap-3">
        {isLoading && <div className="text-sm text-muted-foreground">Carregando…</div>}
        {(data ?? []).map((it) => (
          <IntegrationCard key={it.name} item={it} />
        ))}
      </div>
    </div>
  );
}

function IntegrationCard({ item }: { item: IntegrationStatus }) {
  const test = useServerFn(testIntegration);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const res = await test({ data: { name: item.name as IntegrationName } });
      if (res.ok) toast.success(`${res.label}: OK`);
      else toast.error(`${res.label}: ${res.message}`);
      qc.invalidateQueries({ queryKey: ["integrations"] });
    } catch (e: any) {
      toast.error(e.message ?? "Falha no teste.");
    } finally {
      setBusy(false);
    }
  };

  const hasResult = Boolean(item.last_checked_at);
  const Icon = !hasResult ? HelpCircle : item.ok ? CheckCircle2 : XCircle;
  const iconColor = !hasResult
    ? "text-muted-foreground"
    : item.ok
      ? "text-emerald-600"
      : "text-destructive";

  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-4 p-4">
        <div className="flex items-start gap-3">
          <Icon className={`mt-0.5 h-5 w-5 ${iconColor}`} />
          <div>
            <div className="font-medium">{item.label}</div>
            <div className="text-sm text-muted-foreground">{item.message}</div>
            {hasResult && (
              <div className="mt-0.5 text-xs text-muted-foreground">
                Último teste: {new Date(item.last_checked_at).toLocaleString("pt-BR")}
              </div>
            )}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={run} disabled={busy}>
          <RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />
          Testar
        </Button>
      </CardContent>
    </Card>
  );
}