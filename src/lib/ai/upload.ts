import { createBrowserSupabase } from "@/lib/supabase/client";
import { ALLOWED, FILE_BUCKET, MAX_FILE_BYTES } from "./files";

// Browser side: put one chosen file in the person's private folder and return its path.
export async function uploadAssistantFile(file: File): Promise<{ path: string; name: string } | { error: string }> {
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  if (!(ext in ALLOWED) || file.type !== ALLOWED[ext]) return { error: "Only PDF files for now." };
  if (file.size > MAX_FILE_BYTES) return { error: "That file is over 8 MB. Send a smaller one." };
  const supabase = createBrowserSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: "You are signed out. Sign in again." };
  const safe = file.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "file";
  const path = `${data.user.id}/${Date.now()}-${safe}.${ext}`;
  const { error } = await supabase.storage.from(FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  return error ? { error: "Upload failed. Check your connection and try again." } : { path, name: file.name };
}
