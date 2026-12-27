import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

function getPublicCredentials(): { url: string; anonKey: string } {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey =
    process.env.SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    "";
  return { url: url.trim(), anonKey: anonKey.trim() };
}

export function isSupabasePublicConfigured(): boolean {
  const { url, anonKey } = getPublicCredentials();
  return Boolean(url && anonKey);
}

/**
 * Creates a stateless Supabase client using ONLY public anon/publishable keys.
 * All queries remain strictly subject to PostgreSQL RLS and column-level grants.
 */
export function getPublicSupabaseClient(): SupabaseClient {
  const { url, anonKey } = getPublicCredentials();
  if (!url || !anonKey) {
    throw new SupabaseConfigError(
      "Missing public Supabase configuration (SUPABASE_URL and SUPABASE_ANON_KEY or NEXT_PUBLIC_ equivalents)."
    );
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
