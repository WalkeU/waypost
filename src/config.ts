export interface Config {
  port: number;
  dataDir: string;
  /** Host name that serves the admin UI, the API and MCP. Empty: every host does (local use only). */
  adminHost: string;
  /** Trust X-Forwarded-* headers. Turn on only behind a reverse proxy. */
  trustProxy: boolean;
  maxUploadBytes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const uploadMb = Number(env.MAX_UPLOAD_MB || 25);
  if (!(uploadMb > 0 && uploadMb <= 500)) throw new Error("MAX_UPLOAD_MB must be between 1 and 500");
  return {
    port: Number(env.PORT || 3000),
    dataDir: env.DATA_DIR || "./data",
    adminHost: (env.ADMIN_HOST || "").trim().toLowerCase(),
    trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
    maxUploadBytes: uploadMb * 1024 * 1024,
  };
}
