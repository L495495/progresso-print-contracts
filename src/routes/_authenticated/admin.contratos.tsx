import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { listAllContracts } from "@/lib/contracts-list.functions";
import { ContractsTable } from "@/components/contracts-table";

export const Route = createFileRoute("/_authenticated/admin/contratos")({
  head: () => ({
    meta: [
      { title: "Todos os contratos — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminContractsPage,
});

function AdminContractsPage() {
  const fetchFn = useServerFn(listAllContracts);
  const { data, isLoading, error } = useQuery({
    queryKey: ["all-contracts"],
    queryFn: () => fetchFn(),
  });
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Todos os contratos</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Histórico completo da equipe. Somente administradores.
      </p>
      <ContractsTable
        rows={data ?? []}
        isLoading={isLoading}
        error={error?.message}
        showAuthor
      />
    </div>
  );
}