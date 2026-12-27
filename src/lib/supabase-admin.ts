import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export class SupabaseAdminConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseAdminConfigError";
  }
}

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "SECURITY VIOLATION: supabase-admin.ts must never be executed in a browser/client bundle."
    );
  }
}

function getAdminCredentials(): { url: string; serviceRoleKey: string } {
  assertServerOnly();
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  return { url: url.trim(), serviceRoleKey: serviceRoleKey.trim() };
}

export function isSupabaseAdminConfigured(): boolean {
  const { url, serviceRoleKey } = getAdminCredentials();
  return Boolean(url && serviceRoleKey);
}

/**
 * Server-only Supabase client authenticated with SUPABASE_SERVICE_ROLE_KEY.
 * Strictly for backend Pro wallet verification (`pro_subscriptions`) and
 * gated reads from `v_pro_index_live`. NEVER import in client components or public routes.
 */
export function getServiceRoleSupabaseClient(): SupabaseClient {
  const { url, serviceRoleKey } = getAdminCredentials();
  if (!url || !serviceRoleKey) {
    throw new SupabaseAdminConfigError(
      "Missing server-side Supabase admin configuration (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)."
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
