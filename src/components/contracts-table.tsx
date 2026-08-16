import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ContractListItem } from "@/lib/contracts-list.functions";

const STATUSES = [
  { value: "all", label: "Todos" },
  { value: "draft", label: "Rascunho" },
  { value: "generating", label: "Gerando" },
  { value: "generated", label: "Gerado" },
  { value: "sent", label: "Enviado" },
  { value: "failed", label: "Falhou" },
];

function statusBadge(status: string) {
  const map: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
    draft: { label: "Rascunho", variant: "outline" },
    generating: { label: "Gerando", variant: "secondary" },
    generated: { label: "Gerado", variant: "secondary" },
    sent: { label: "Enviado", variant: "default" },
    failed: { label: "Falhou", variant: "destructive" },
  };
  const s = map[status] ?? { label: status, variant: "outline" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function formatCnpj(cnpj: string) {
  const d = cnpj.replace(/\D/g, "");
  if (d.length !== 14) return cnpj;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function ContractsTable({
  rows,
  isLoading,
  error,
  showAuthor,
}: {
  rows: ContractListItem[];
  isLoading: boolean;
  error?: string;
  showAuthor: boolean;
}) {
  const [status, setStatus] = useState("all");
  const filtered = useMemo(
    () => (status === "all" ? rows : rows.filter((r) => r.status === status)),
    [rows, status],
  );

  return (
    <Card>
      <CardContent className="p-4">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="text-sm text-muted-foreground">
            {isLoading ? "Carregando…" : `${filtered.length} contrato(s)`}
          </div>
          <div className="w-48">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                <th className="py-2 pr-3">Cliente</th>
                <th className="py-2 pr-3">CNPJ</th>
                <th className="py-2 pr-3">Email</th>
                {showAuthor && <th className="py-2 pr-3">Funcionário</th>}
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Criado em</th>
                <th className="py-2 pr-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">
                    {r.client?.razao_social ?? "—"}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {r.client ? formatCnpj(r.client.cnpj) : "—"}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">{r.recipient_email}</td>
                  {showAuthor && (
                    <td className="py-2 pr-3 text-muted-foreground">
                      {r.created_by_name ?? "—"}
                    </td>
                  )}
                  <td className="py-2 pr-3">
                    {statusBadge(r.status)}
                    {r.status === "failed" && r.error_step && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Passo: {r.error_step}
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {new Date(r.created_at).toLocaleString("pt-BR")}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    <Button asChild variant="ghost" size="sm">
                      <Link to="/contrato-confirmacao/$id" params={{ id: r.id }}>
                        Abrir
                      </Link>
                    </Button>
                  </td>
                </tr>
              ))}
              {!isLoading && filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={showAuthor ? 7 : 6}
                    className="py-6 text-center text-sm text-muted-foreground"
                  >
                    Nenhum contrato encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}