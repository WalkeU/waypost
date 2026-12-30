import { AppError } from "./errors.ts";

const OFFICE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};

/** Decides the type from the content, never from what the client claims. No SVG or HTML: they can carry scripts. */
export function detectMime(data: Buffer, name: string): string | null {
  const head = data.toString("latin1", 0, 12);
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("PK\x03\x04")) return OFFICE[name.split(".").pop()!.toLowerCase()] ?? null;
  return null;
}

export function safeFileName(value: unknown): string {
  if (typeof value !== "string") throw new AppError(400, "The file needs a name");
  const name = value
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069"*/:<>?\\|%#]/g, "")
    .replace(/^[.\s]+|\s+$/g, "")
    .slice(-120);
  if (!name) throw new AppError(400, "The file needs a name");
  return name;
}

export function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
