// Files sent to the assistant: PDF, and pictures (the browser shrinks every picture to a JPEG before upload). Video is not switched on.
export const FILE_BUCKET = "assistant-files";
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 2;
export const ALLOWED: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

// A path is only accepted if it sits in the caller's own folder and has a safe name and an allowed type.
export function validFilePath(path: unknown, userId: string): path is string {
  if (typeof path !== "string" || path.length > 200) return false;
  const m = new RegExp(`^${userId.replace(/[^a-f0-9-]/gi, "")}/([A-Za-z0-9._-]{1,120})\\.([a-z0-9]{2,5})$`).exec(path);
  return !!m && !m[1].includes("..") && m[2] in ALLOWED;
}
export const mimeOf = (path: string) => ALLOWED[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream";
export const fileLabel = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/^\d+-/, "");
// What the person's message says when they send a file and no words.
export const DEFAULT_FILE_MESSAGE = "Look at the attached file. Tell me what it is and what matters in it, then suggest what to do.";
