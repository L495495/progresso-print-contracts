// Insert helper for public.generation_logs.
//
// The real database column for structured context is `detail jsonb` (plus
// `message text`). There is NO `payload` column: writing `payload` makes
// PostgREST reject the insert, which previously went unnoticed because the
// callsites ignored the returned error. This helper is the single writer and
// it NEVER swallows an error.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";

export type GenerationLogStatus = "success" | "error" | "info";

/** Real shape of public.generation_logs (generated types are stale). */
export type GenerationLogInsert = {
  contract_id: string;
  step: string;
  status: GenerationLogStatus;
  message?: string | null;
  detail?: Json | null;
};

export class GenerationLogError extends Error {
  readonly step: string;
  constructor(step: string, message: string) {
    super(`Falha ao registrar log de geração (step=${step}): ${message}`);
    this.name = "GenerationLogError";
    this.step = step;
  }
}

/**
 * Writes one generation_logs row.
 *
 * @param critical when true, a persistence failure is thrown to the caller.
 *                 When false the error is still surfaced on the server console
 *                 (never silently dropped) and returned to the caller.
 *
 * Logged output contains only the contract id, step and the database error
 * message — no recipient, no client data, no attachment bytes, no secrets.
 */
export async function insertGenerationLog(
  supabase: SupabaseClient<Database>,
  entry: GenerationLogInsert,
  options: { critical?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = {
    contract_id: entry.contract_id,
    step: entry.step,
    status: entry.status,
    message: entry.message ?? null,
    detail: entry.detail ?? null,
  };

  // Cast is required only because src/integrations/supabase/types.ts is
  // generated and currently stale (declares `payload` instead of `detail`).
  const { error } = await supabase
    .from("generation_logs")
    .insert(row as unknown as Database["public"]["Tables"]["generation_logs"]["Insert"]);

  if (!error) return { ok: true };

  console.error(
    `[generation_logs] insert falhou · contract_id=${entry.contract_id} step=${entry.step}: ${error.message}`,
  );
  if (options.critical) throw new GenerationLogError(entry.step, error.message);
  return { ok: false, error: error.message };
}