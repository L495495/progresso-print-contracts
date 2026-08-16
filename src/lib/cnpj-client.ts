import { supabase } from "@/integrations/supabase/client";
import { isValidCnpj, onlyDigits } from "./cnpj";
import type { CnpjLookupResult } from "./cnpj.functions";

function normalizeReceita(
  j: Record<string, unknown>,
  isCnpjWs = false,
): CnpjLookupResult["receita"] {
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

export async function lookupCnpjClient(input: string): Promise<CnpjLookupResult> {
  const cnpj = onlyDigits(input);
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

  const { data: existing } = await supabase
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
}