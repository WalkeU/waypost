import { formatSize } from "./files.ts";
import type { Block, FileInfo, FullPage, Page, Theme } from "./store.ts";

const STRINGS = {
  en: { privacy: "Privacy", back: "Back", notFound: "This page does not exist.", download: "Download" },
  hu: { privacy: "Adatvédelem", back: "Vissza", notFound: "Ez az oldal nem létezik.", download: "Letöltés" },
};

const FONT_STACKS: Record<Theme["font"], string> = {
  archivo: '"Archivo", system-ui, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: 'Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif',
};

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const paragraphs = (s: string) =>
  s.split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");

export const mediaUrl = (f: FileInfo) => `/media/${f.id}/${encodeURIComponent(f.name)}`;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** Black or white, whichever reads better on the given colour. */
export const readableOn = (hex: string) => (luminance(hex) > 0.179 ? "#000000" : "#ffffff");

function shell(page: Page, title: string, nonce: string, head: string, body: string): string {
  const t = page.theme;
  const scheme = luminance(t.background) > 0.179 ? "light" : "dark";
  return `<!doctype html>
<html lang="${page.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="theme-color" content="${t.background}">
${head}<style nonce="${nonce}">:root{color-scheme:${scheme};--bg:${t.background};--surface:${t.surface};--text:${t.text};--muted:${t.muted};--accent:${t.accent};--on-accent:${readableOn(t.accent)};--font:${FONT_STACKS[t.font]}}</style>
<link rel="stylesheet" href="/assets/page.css">
</head>
<body>
${body}
</body>
</html>`;
}

function renderBlock(block: Block, files: Map<string, FileInfo>, lang: Page["lang"], eager: boolean): string {
  if (block.type === "heading") return block.title ? `<h2>${esc(block.title)}</h2>` : "";
  if (block.type === "text") {
    return `<div class="note">${block.title ? `<h3>${esc(block.title)}</h3>` : ""}${paragraphs(block.text)}</div>`;
  }
  const file = block.type === "file" && block.file_id ? files.get(block.file_id) : undefined;
  const href = block.type === "file" ? file && mediaUrl(file) : block.url;
  if (!href) return ""; // Nothing to open yet, so do not show a dead card.
  const image = block.image_id ? files.get(block.image_id) : undefined;
  const meta = file
    ? `<span class="meta">${esc(file.name.split(".").pop()!.toUpperCase())} · ${formatSize(file.size)}</span>`
    : "";
  const external = !file && /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : "";
  return `<a class="card${block.featured ? " featured" : ""}${image ? " has-image" : ""}" href="${esc(href)}" data-block="${block.id}"${external}>
${image ? `<img src="${mediaUrl(image)}" alt="" ${eager ? "" : 'loading="lazy" '}decoding="async">` : ""}
<span class="body"><strong>${esc(block.title || file?.name || href)}</strong>${block.text ? `<span class="text">${esc(block.text)}</span>` : ""}${meta}${block.featured && file ? `<span class="button">${STRINGS[lang].download}</span>` : ""}</span>
</a>`;
}

export function renderPage(page: FullPage, opts: { nonce: string; origin: string; base: string; preview: boolean }): string {
  const files = new Map(page.files.map((f) => [f.id, f]));
  const avatar = page.avatar_id ? files.get(page.avatar_id) : undefined;
  const banner = page.banner_id ? files.get(page.banner_id) : undefined;
  const description = page.description || page.bio.replace(/\s+/g, " ").slice(0, 200);
  const cover = banner ?? avatar;
  const url = `${opts.origin}${page.host ? "/" : opts.base || "/"}`;
  const head = [
    page.noindex || opts.preview ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url)}">`,
    description && `<meta name="description" content="${esc(description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(page.title)}">`,
    description && `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    cover && `<meta property="og:image" content="${esc(opts.origin + mediaUrl(cover))}">`,
    avatar && `<link rel="icon" href="${mediaUrl(avatar)}">`,
    opts.preview ? "" : `<script src="/assets/page.js" defer data-page="${page.id}"></script>`,
  ].filter(Boolean).join("\n") + "\n";
  const visible = page.blocks.filter((b) => b.visible);
  const socials = page.socials.length
    ? `<ul class="socials">${page.socials.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener me">${esc(s.label)}</a></li>`).join("")}</ul>`
    : "";
  const footer = [
    page.footer && `<span>${esc(page.footer)}</span>`,
    page.privacy && `<a href="${opts.base}/privacy">${STRINGS[page.lang].privacy}</a>`,
  ].filter(Boolean).join("");
  return shell(page, page.title, opts.nonce, head, `<main>
<header>
${banner ? `<img class="banner" src="${mediaUrl(banner)}" alt="">` : ""}
<div class="id">${avatar ? `<img class="avatar" src="${mediaUrl(avatar)}" alt="">` : ""}<h1>${esc(page.title)}</h1></div>
${page.bio ? `<div class="bio">${paragraphs(page.bio)}</div>` : ""}
${socials}
</header>
<div class="blocks">
${visible.map((b, i) => renderBlock(b, files, page.lang, i < 2)).join("\n")}
</div>
${footer ? `<footer>${footer}</footer>` : ""}
</main>`);
}

export function renderPrivacy(page: Page, nonce: string, base: string): string {
  const s = STRINGS[page.lang];
  return shell(page, `${s.privacy} · ${page.title}`, nonce, '<meta name="robots" content="noindex">\n', `<main class="document">
<a class="back" href="${base || "/"}">${s.back}: ${esc(page.title)}</a>
<h1>${s.privacy}</h1>
${paragraphs(page.privacy)}
</main>`);
}

export function renderNotFound(): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>404</title><p>${STRINGS.en.notFound}</p></html>`;
}
