import { createBrowserClient } from "@supabase/ssr";

// Browser client, used only for uploading files straight to private storage (the app server accepts at most ~4.5 MB per request).
export function createBrowserSupabase() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
}
