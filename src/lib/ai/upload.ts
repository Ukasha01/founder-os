import { createBrowserSupabase } from "@/lib/supabase/client";
import { ALLOWED, FILE_BUCKET, MAX_FILE_BYTES } from "./files";

// Browser side: put one chosen file in the person's private folder and return its path.
// A picture is re-drawn as a JPEG no bigger than 2400 px on its longest side. That keeps it small and readable, fixes the rotation,
// and drops the hidden photo data (including GPS location) before anything leaves the phone.
async function shrinkPicture(file: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext("2d"); if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }) : null;
  } catch { return null; }
}

export async function uploadAssistantFile(input: File): Promise<{ path: string; name: string } | { error: string }> {
  let file = input;
  if (file.type.startsWith("image/")) {
    const small = await shrinkPicture(file);
    if (!small) return { error: "I could not read that picture. Try a JPG or PNG." };
    file = small;
  }
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  if (!(ext in ALLOWED) || file.type !== ALLOWED[ext]) return { error: "Send a picture, screenshot or PDF." };
  if (file.size > MAX_FILE_BYTES) return { error: "That file is over 8 MB. Send a smaller one." };
  const supabase = createBrowserSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: "You are signed out. Sign in again." };
  const safe = file.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "file";
  const path = `${data.user.id}/${Date.now()}-${safe}.${ext}`;
  const { error } = await supabase.storage.from(FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  return error ? { error: "Upload failed. Check your connection and try again." } : { path, name: input.name };
}
