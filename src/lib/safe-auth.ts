// Wrapper around requireSupabaseAuth that guarantees any thrown error is a
// plain Error. Supabase AuthError instances (and some fetch failures) contain
// non-serializable fields that break TanStack's Seroval RPC serialization,
// surfacing to the client as HTTP 500 "Seroval Error (step: 3)".
//
// We replicate the auto-generated middleware logic instead of depending on it,
// because a dependency middleware that throws runs before this wrapper's
// .server handler, so a try/catch around next() would never see the error.
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (isNewSupabaseApiKey(supabaseKey) && headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function toPlainError(err: unknown, fallback: string): Error {
  if (err instanceof Error) {
    // Rebuild as a plain Error so Seroval can serialize it — subclasses like
    // AuthError carry non-serializable fields (status, cause, etc.).
    return new Error(err.message || fallback);
  }
  return new Error(typeof err === "string" ? err : fallback);
}

export const requireSupabaseAuthSafe = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    // Use APP_SUPABASE_* overrides — the managed SUPABASE_URL aponta para outro projeto.
    const SUPABASE_URL = process.env.APP_SUPABASE_URL || process.env.SUPABASE_URL;
    const SUPABASE_PUBLISHABLE_KEY =
      process.env.APP_SUPABASE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
      throw new Error("Backend indisponível: variáveis de ambiente Supabase ausentes.");
    }

    const request = getRequest();
    if (!request?.headers) {
      throw new Error("Não autorizado: cabeçalhos da requisição indisponíveis.");
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new Error("Não autorizado: sessão não encontrada. Faça login novamente.");
    }

    const token = authHeader.replace("Bearer ", "");
    if (!token || token.split(".").length !== 3) {
      throw new Error("Não autorizado: token inválido. Faça login novamente.");
    }

    const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      global: {
        fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
        headers: { Authorization: `Bearer ${token}` },
      },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });

    let claims: Record<string, unknown> | undefined;
    try {
      const { data, error } = await supabase.auth.getClaims(token);
      if (error || !data?.claims) {
        throw new Error("Não autorizado: token inválido. Faça login novamente.");
      }
      claims = data.claims as Record<string, unknown>;
    } catch (err) {
      throw toPlainError(err, "Não autorizado: falha ao validar sessão.");
    }

    const userId = claims?.sub;
    if (typeof userId !== "string" || !userId) {
      throw new Error("Não autorizado: usuário não identificado no token.");
    }

    try {
      return await next({ context: { supabase, userId, claims } });
    } catch (err) {
      throw toPlainError(err, "Erro inesperado ao processar a requisição.");
    }
  },
);