import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuthSafe as requireSupabaseAuth } from "@/lib/safe-auth";
import { isValidCnpj, onlyDigits } from "./cnpj";

export type CnpjLookupResult = {
  ok: boolean;
  error?: string;
  cnpj: string;
  receita?: {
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
  existing_client?: {
    id: string;
    email: string | null;
    ploomes_contact_id: number | null;
  } | null;
};

function normalizeReceita(j: Record<string, unknown>, isCnpjWs = false): CnpjLookupResult["receita"] {
  const s = (v: unknown) =>
    typeof v === "string" && v.length > 0 ? v : null;

  const municipio = isCnpjWs
    ? typeof j.municipio === "object" && j.municipio !== null
      ? s((j.municipio as Record<string, unknown>).descricao)
      : null
    : s(j.municipio);

  return {
    razao_social: s(j.razao_social),
    nome_fantasia: s(j.nome_fantasia),
    logradouro: s(j.logradouro),
    numero: s(j.numero),
    complemento: s(j.complemento),
    bairro: s(j.bairro),
    municipio,
    uf: s(j.uf),
    cep: s(j.cep),
    email: s(j.email),
    telefone: s(j.ddd_telefone_1),
    situacao_cadastral: s(j.descricao_situacao_cadastral),
  };
}

export const lookupCnpj = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { cnpj: string }) => data)
  .handler(async ({ data, context }): Promise<CnpjLookupResult> => {
    const cnpj = onlyDigits(data.cnpj);
    if (!isValidCnpj(cnpj)) {
      return { ok: false, cnpj, error: "CNPJ inválido." };
    }

    let receita: CnpjLookupResult["receita"] | undefined;
    try {
      const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      if (res.ok) {
        const j = (await res.json()) as Record<string, unknown>;
        receita = normalizeReceita(j);
      } else if (res.status !== 404) {
        // Fallback para cnpj.ws quando BrasilAPI retorna erro não-404 (ex: 429)
        const fallback = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`);
        if (!fallback.ok) {
          return {
            ok: false,
            cnpj,
            error:
              fallback.status === 404
                ? "CNPJ não encontrado na Receita Federal."
                : "Não foi possível consultar a Receita agora. Tente novamente.",
          };
        }
        const j = (await fallback.json()) as Record<string, unknown>;
        receita = normalizeReceita(j, true);
      } else {
        return {
          ok: false,
          cnpj,
          error: "CNPJ não encontrado na Receita Federal.",
        };
      }
    } catch {
      return {
        ok: false,
        cnpj,
        error: "Falha de rede ao consultar a Receita. Tente novamente.",
      };
    }


    // Verifica se já existe cliente cadastrado
    const { data: existing } = await context.supabase
      .from("clients")
      .select("id,email,ploomes_contact_id")
      .eq("cnpj", cnpj)
      .maybeSingle();

    return {
      ok: true,
      cnpj,
      receita,
      existing_client: existing ?? null,
    };
  });