import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Search, Plus, Trash2, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import type { CnpjLookupResult } from "@/lib/cnpj.functions";
import { lookupCnpjClient } from "@/lib/cnpj-client";
import { useServerFn } from "@tanstack/react-start";
import { generateContract } from "@/lib/contracts.functions";
import { formatCnpj, onlyDigits } from "@/lib/cnpj";

export const Route = createFileRoute("/_authenticated/gerar-contrato")({
  head: () => ({
    meta: [
      { title: "Gerar contrato — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: GerarContratoPage,
});

type EquipmentRow = { id: string; name: string; serial_number: string };

function GerarContratoPage() {
  const navigate = useNavigate();
  const [cnpj, setCnpj] = useState("");
  const [looking, setLooking] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [lookup, setLookup] = useState<CnpjLookupResult | null>(null);
  const [email, setEmail] = useState("");
  const [equipment, setEquipment] = useState<EquipmentRow[]>([
    { id: crypto.randomUUID(), name: "", serial_number: "" },
  ]);
  const doGenerate = useServerFn(generateContract);

  const client = lookup?.ok ? lookup : null;
  const canSubmit =
    !!client &&
    email.trim().length > 3 &&
    equipment.length > 0 &&
    equipment.every((e) => e.name.trim() && e.serial_number.trim());

  const runLookup = async () => {
    const digits = onlyDigits(cnpj);
    if (digits.length !== 14) {
      toast.error("Informe um CNPJ com 14 dígitos.");
      return;
    }
    setLooking(true);
    try {
      const result = await lookupCnpjClient(digits);
      setLookup(result);
      if (!result.ok) {
        toast.error(result.error ?? "Não foi possível consultar o CNPJ.");
      } else if (result.existing_client?.email && !email) {
        setEmail(result.existing_client.email);
      }
    } catch {
      toast.error("Erro inesperado ao consultar o CNPJ.");
    } finally {
      setLooking(false);
    }
  };

  const addRow = () =>
    setEquipment((rows) => [
      ...rows,
      { id: crypto.randomUUID(), name: "", serial_number: "" },
    ]);

  const removeRow = (id: string) =>
    setEquipment((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== id) : rows));

  const updateRow = (id: string, patch: Partial<EquipmentRow>) =>
    setEquipment((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const handleGenerate = async () => {
    if (!client?.receita) return;
    setGenerating(true);
    try {
      const result = await doGenerate({
        data: {
          cnpj: client.cnpj,
          recipient_email: email.trim(),
          receita: client.receita,
          equipment: equipment.map((e) => ({
            name: e.name,
            serial_number: e.serial_number,
          })),
        },
      });
      if (result.ok) {
        toast.success("Contrato gerado com sucesso.");
        navigate({
          to: "/contrato-confirmacao/$id",
          params: { id: result.contract_id },
        });
      } else {
        toast.error(`Falha em ${result.error_step}: ${result.error}`);
        if (result.contract_id) {
          navigate({
            to: "/contrato-confirmacao/$id",
            params: { id: result.contract_id },
          });
        }
      }
    } catch (e) {
      toast.error(`Erro inesperado: ${(e as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Novo contrato</h1>
        <p className="text-sm text-muted-foreground">
          Busque o cliente pelo CNPJ, confira os dados, informe os equipamentos e gere o contrato.
        </p>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Cliente</CardTitle>
            <CardDescription>Consulta pela Receita Federal (BrasilAPI).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="cnpj">CNPJ</Label>
                <Input
                  id="cnpj"
                  inputMode="numeric"
                  placeholder="00.000.000/0000-00"
                  value={cnpj}
                  onChange={(e) => setCnpj(formatCnpj(e.target.value))}
                />
              </div>
              <div className="flex items-end">
                <Button type="button" onClick={runLookup} disabled={looking} className="w-full sm:w-auto">
                  {looking ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Search className="mr-2 h-4 w-4" /> Buscar
                    </>
                  )}
                </Button>
              </div>
            </div>

            {lookup && !lookup.ok && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{lookup.error}</span>
              </div>
            )}

            {client?.receita && (
              <div className="space-y-2 rounded-md border bg-muted/40 p-4 text-sm">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span className="font-semibold">{client.receita.razao_social}</span>
                </div>
                {client.receita.nome_fantasia && (
                  <div className="text-muted-foreground">{client.receita.nome_fantasia}</div>
                )}
                <div className="text-muted-foreground">
                  CNPJ {formatCnpj(client.cnpj)}
                  {client.receita.situacao_cadastral
                    ? ` · ${client.receita.situacao_cadastral}`
                    : ""}
                </div>
                {(client.receita.logradouro || client.receita.municipio) && (
                  <div className="text-muted-foreground">
                    {[
                      client.receita.logradouro,
                      client.receita.numero,
                      client.receita.bairro,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    {client.receita.municipio
                      ? ` — ${client.receita.municipio}/${client.receita.uf ?? ""}`
                      : ""}
                    {client.receita.cep ? ` · CEP ${client.receita.cep}` : ""}
                  </div>
                )}
                <div className="pt-1 text-xs">
                  {client.existing_client ? (
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800">
                      Cliente já cadastrado
                    </span>
                  ) : (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">
                      Novo cliente — será criado na geração
                    </span>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Envio</CardTitle>
            <CardDescription>Email para envio do contrato.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1.5">
              <Label htmlFor="email">Email do destinatário</Label>
              <Input
                id="email"
                type="email"
                placeholder="contato@cliente.com.br"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">3. Equipamentos</CardTitle>
              <CardDescription>Adicione cada equipamento com número de série.</CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={addRow}>
              <Plus className="mr-1 h-4 w-4" /> Adicionar
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {equipment.map((row, idx) => (
              <div key={row.id} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor={`name-${row.id}`}>Equipamento {idx + 1}</Label>
                  <Input
                    id={`name-${row.id}`}
                    placeholder="Ex: Multifuncional Ricoh IM C3000"
                    value={row.name}
                    onChange={(e) => updateRow(row.id, { name: e.target.value })}
                  />
                </div>
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor={`serial-${row.id}`}>Nº de série</Label>
                  <Input
                    id={`serial-${row.id}`}
                    placeholder="Ex: C3000-9982-2025"
                    value={row.serial_number}
                    onChange={(e) => updateRow(row.id, { serial_number: e.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeRow(row.id)}
                  disabled={equipment.length === 1}
                  aria-label="Remover equipamento"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end">
          <Button size="lg" onClick={handleGenerate} disabled={!canSubmit || generating}>
            {generating ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Gerando…
              </>
            ) : (
              "Gerar Contrato"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}