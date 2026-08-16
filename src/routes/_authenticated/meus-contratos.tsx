import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { listMyContracts } from "@/lib/contracts-list.functions";
import { ContractsTable } from "@/components/contracts-table";

export const Route = createFileRoute("/_authenticated/meus-contratos")({
  head: () => ({
    meta: [
      { title: "Meus contratos — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: MyContractsPage,
});

function MyContractsPage() {
  const fetchFn = useServerFn(listMyContracts);
  const { data, isLoading, error } = useQuery({
    queryKey: ["my-contracts"],
    queryFn: () => fetchFn(),
  });
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-4 text-2xl font-bold tracking-tight">Meus contratos</h1>
      <ContractsTable
        rows={data ?? []}
        isLoading={isLoading}
        error={error?.message}
        showAuthor={false}
      />
    </div>
  );
}