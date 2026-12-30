import { lang, setLang, t } from "./i18n.js";

const app = document.getElementById("app");
const statusBar = document.getElementById("status");
const state = { page: null, pages: [], tab: "content", open: new Set() };

/** h("a.button", { href: "/" }, "Text"): builds elements, never parses HTML. */
function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split(".");
  const el = document.createElement(tag);
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

let statusTimer;
function say(message, isError = false) {
  clearTimeout(statusTimer);
  statusBar.textContent = message;
  statusBar.className = isError ? "shown error" : "shown";
  statusTimer = setTimeout(() => (statusBar.className = ""), isError ? 7000 : 1500);
}

async function api(method, path, body) {
  const raw = body instanceof Blob;
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { "x-waypost": "1", ...(body && !raw ? { "content-type": "application/json" } : {}) },
      body: raw ? body : body && JSON.stringify(body),
    });
  } catch {
    throw new Error(t("No connection to the server"));
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "login") start();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}
/** Runs an action from the UI and shows its error. Returns true on success. */
async function attempt(fn) {
  try {
    await fn();
    return true;
  } catch (err) {
    say(err.message, true);
    return false;
  }
}

async function copy(value, shown) {
  if (navigator.clipboard) await navigator.clipboard.writeText(value);
  else { // Plain HTTP on a local network has no clipboard API.
    getSelection().selectAllChildren(shown);
    document.execCommand("copy");
  }
  say(t("Copied"));
}

function confirmDialog(message, action) {
  return new Promise((resolve) => {
    const dialog = h("dialog", { onclose: () => (dialog.remove(), resolve(dialog.returnValue === "yes")) },
      h("p", {}, message),
      h("form.row", { method: "dialog" },
        h("button", { value: "no", autofocus: true }, t("Cancel")),
        h("button.danger", { value: "yes" }, action)));
    document.body.append(dialog);
    dialog.showModal();
  });
}

let fieldId = 0;
function field(label, input, hint) {
  input.id = `f${++fieldId}`;
  if (hint) input.setAttribute("aria-describedby", `${input.id}h`);
  return h("div.field", {}, h("label", { htmlFor: input.id }, label), input, hint && h("small", { id: `${input.id}h` }, hint));
}
const check = (label, checked, onchange) =>
  h("label.check", {}, h("input", { type: "checkbox", checked, onchange: (e) => onchange(e.target.checked) }), label);

// Login and setup

async function start() {
  const s = await api("GET", "state").catch((err) => (say(err.message, true), null));
  if (!s) return;
  if (s.user) return loadPages();
  const name = h("input", { autocomplete: "username", required: true });
  const password = h("input", { type: "password", required: true, minLength: s.setup ? 12 : 0, autocomplete: s.setup ? "new-password" : "current-password" });
  const code = h("input", { required: true, autocomplete: "off", spellcheck: false });
  const submit = (e) => {
    e.preventDefault();
    attempt(async () => {
      await api("POST", s.setup ? "setup" : "login", { code: code.value, name: name.value, password: password.value });
      await loadPages();
    });
  };
  app.replaceChildren(h("main.login", {},
    h("img", { src: "/assets/logo.svg", alt: "", width: 48, height: 48 }),
    h("h1", {}, s.setup ? t("Create your account") : "Waypost"),
    h("form", { onsubmit: submit },
      s.setup && field(t("Setup code"), code, t("The code is in the server log.")),
      field(t("User name"), name),
      field(t("Password"), password, s.setup && t("At least 12 characters.")),
      h("button.primary", {}, s.setup ? t("Create account") : t("Log in"))),
    langPicker()));
  (s.setup ? code : name).focus();
}
const langPicker = () =>
  h("select.lang", { ariaLabel: t("Language"), onchange: (e) => setLang(e.target.value) },
    h("option", { value: "en", selected: lang === "en" }, "English"),
    h("option", { value: "hu", selected: lang === "hu" }, "Magyar"));

// Shell

async function loadPages(id = Number(localStorage.getItem("page"))) {
  state.pages = await api("GET", "pages");
  const chosen = state.pages.find((p) => p.id === id) ?? state.pages[0];
  if (chosen) await openPage(chosen.id);
  else newPage();
}
async function openPage(id) {
  state.page = await api("GET", `pages/${id}`);
  localStorage.setItem("page", id);
  render();
}
function topbar() {
  return h("header.top", {},
    h("img", { src: "/assets/logo.svg", alt: "Waypost", width: 32, height: 32 }),
    state.pages.length > 0 && h("select", { ariaLabel: t("Page"), onchange: (e) => attempt(() => openPage(Number(e.target.value))) },
      state.pages.map((p) => h("option", { value: p.id, selected: p.id === state.page?.id }, p.title))),
    h("button", { onclick: newPage }, t("New page")),
    h("span.spacer"),
    h("button.quiet", { onclick: () => attempt(tokens) }, t("API tokens")),
    langPicker(),
    h("button.quiet", { onclick: () => attempt(async () => (await api("POST", "logout"), start())) }, t("Log out")));
}

function newPage() {
  const title = h("input", { required: true, maxLength: 100 });
  const slug = h("input", { required: true, maxLength: 60, pattern: "[a-z0-9]+(-[a-z0-9]+)*", spellcheck: false });
  let touched = false;
  slug.addEventListener("input", () => (touched = true));
  title.addEventListener("input", () => {
    if (!touched) slug.value = title.value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  });
  const submit = (e) => {
    e.preventDefault();
    attempt(async () => loadPages((await api("POST", "pages", { title: title.value, slug: slug.value, lang })).id));
  };
  app.replaceChildren(topbar(), h("main.narrow", {},
    h("h1", {}, state.pages.length ? t("New page") : t("No pages yet")),
    h("p", {}, t("Make a page for your first channel. It stays hidden until you publish it.")),
    h("form", { onsubmit: submit },
      field(t("Title"), title),
      field(t("Short name"), slug, t("Part of the address: a-z, 0-9 and hyphens.")),
      h("div.row", {}, h("button.primary", {}, t("Create page")),
        state.pages.length > 0 && h("button", { type: "button", onclick: render }, t("Cancel"))))));
  title.focus();
}

const TABS = { content: ["Content", contentTab], look: ["Look", lookTab], settings: ["Settings", settingsTab], stats: ["Statistics", statsTab] };

let preview;
function render() {
  const p = state.page;
  const panel = h("section.panel");
  preview = h("iframe", { src: `/${p.slug}`, title: t("Preview") });
  app.replaceChildren(topbar(), h("div.layout", {},
    h("main", {},
      h("div.page-head", {},
        h("h1", {}, p.title),
        h("span.pill", { className: p.published ? "pill on" : "pill" }, p.published ? t("Published") : t("Not published")),
        h("span.spacer"),
        p.published && h("a.button", { href: p.host ? `https://${p.host}/` : `/${p.slug}`, target: "_blank", rel: "noopener" }, t("Open page")),
        h("button", { className: p.published ? "" : "primary", onclick: () => save({ published: !p.published }, true) }, p.published ? t("Unpublish") : t("Publish"))),
      h("nav.tabs", {}, Object.entries(TABS).map(([key, [label]]) =>
        h("button", { "aria-current": key === state.tab ? "page" : null, onclick: () => ((state.tab = key), render()) }, t(label)))),
      panel),
    h("aside", { ariaLabel: t("Preview") }, preview)));
  TABS[state.tab][1](panel);
}
function refreshPreview() {
  preview?.contentWindow?.location.replace(`/${state.page.slug}`);
}
function save(fields, redraw = false) {
  return attempt(async () => {
    state.page = await api("PATCH", `pages/${state.page.id}`, fields);
    const listed = state.pages.find((p) => p.id === state.page.id);
    Object.assign(listed, { title: state.page.title, slug: state.page.slug });
    say(t("Saved"));
    redraw ? render() : refreshPreview();
  });
}
const pageInput = (key, props = {}) =>
  h(props.rows ? "textarea" : "input", { value: state.page[key] ?? "", ...props, onchange: (e) => save({ [key]: e.target.value }, key === "title" || key === "slug") });

// Files

async function upload(file) {
  say(`${t("Uploading")}: ${file.name}`);
  const saved = await api("POST", `pages/${state.page.id}/files?name=${encodeURIComponent(file.name)}`, file);
  state.page.files.unshift(saved);
  return saved.id;
}
function filePicker(label, current, images, onpick, hint) {
  const files = state.page.files.filter((f) => !images || f.mime.startsWith("image/"));
  const chosen = files.find((f) => f.id === current);
  const input = h("input", {
    type: "file", className: "file", accept: images ? "image/png,image/jpeg,image/webp,image/gif" : ".pdf,.zip,.docx,.xlsx,.pptx,image/png,image/jpeg,image/webp,image/gif",
    onchange: () => input.files[0] && attempt(async () => onpick(await upload(input.files[0]))),
  });
  const select = h("select", { ariaLabel: `${label}: ${t("Uploaded before")}`, onchange: (e) => onpick(e.target.value || null) },
    h("option", { value: "" }, t("None")),
    files.map((f) => h("option", { value: f.id, selected: f.id === current }, f.name)));
  return h("div.field", {}, h("span.label", {}, label),
    h("div.picker", {},
      images && chosen && h("img", { src: `/media/${chosen.id}/x`, alt: "" }),
      files.length > 0 && select,
      h("label.button", {}, chosen ? t("Replace") : t("Choose file"), input)),
    hint && h("small", {}, hint));
}

// Content

function contentTab(panel) {
  const p = state.page;
  panel.append(field(t("Introduction"), pageInput("bio", { rows: 3, maxLength: 600 })), socialsEditor(), h("h2", {}, t("Blocks")), blockList());
}
function socialsEditor() {
  const list = h("div.socials");
  const read = () => [...list.children].map((r) => ({ label: r.children[0].value.trim(), url: r.children[1].value.trim() }));
  const commit = () => {
    const socials = read().filter((s) => s.label && s.url);
    if (JSON.stringify(socials) !== JSON.stringify(state.page.socials)) save({ socials });
  };
  const row = (s = { label: "", url: "" }) => {
    const el = h("div.social", {},
      h("input", { value: s.label, placeholder: "Instagram", ariaLabel: t("Label"), maxLength: 40, onchange: commit }),
      h("input", { value: s.url, type: "url", placeholder: "https://", ariaLabel: t("Address"), onchange: commit }),
      h("button.quiet", { type: "button", onclick: () => (el.remove(), commit()) }, t("Remove")));
    return el;
  };
  list.append(...state.page.socials.map(row));
  return h("div.field", {}, h("span.label", {}, t("Social links")), list,
    h("button", { type: "button", onclick: () => { const r = row(); list.append(r); r.firstChild.focus(); } }, t("Add social link")));
}

function blockList() {
  const box = h("div.blocks");
  const reload = async () => {
    state.page = await api("GET", `pages/${state.page.id}`);
    box.replaceWith(blockList());
    refreshPreview();
  };
  const move = (from, to) => attempt(async () => {
    const ids = state.page.blocks.map((b) => b.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    await api("PUT", `pages/${state.page.id}/order`, { ids });
    await reload();
  });
  const add = (type) => attempt(async () => {
    const block = await api("POST", `pages/${state.page.id}/blocks`, { type });
    state.open.add(block.id);
    await reload();
    document.querySelector(`[data-id="${block.id}"] input`)?.focus();
  });
  if (!state.page.blocks.length) box.append(h("p.empty", {}, t("This page is empty. Add a link or a download.")));
  state.page.blocks.forEach((b, i) => {
    const patch = (fields, redraw) => attempt(async () => {
      Object.assign(b, await api("PATCH", `blocks/${b.id}`, fields));
      say(t("Saved"));
      title.textContent = b.title || t("Untitled");
      redraw ? await reload() : refreshPreview();
    });
    const input = (key, props = {}) => h(props.rows ? "textarea" : "input", { value: b[key], ...props, onchange: (e) => patch({ [key]: e.target.value }) });
    const title = h("strong", {}, b.title || t("Untitled"));
    const card = b.type === "link" || b.type === "file";
    box.append(h("details.block", {
      open: state.open.has(b.id), "data-id": b.id,
      ontoggle: (e) => state.open[e.target.open ? "add" : "delete"](b.id),
    },
      h("summary", {}, title, h("span.kind", {}, t(b.type) + (b.visible ? "" : `, ${t("hidden")}`))),
      h("div.fields", {},
        field(t("Title"), input("title", { maxLength: 140 })),
        b.type === "link" && field(t("Address"), input("url", { type: "url", placeholder: "https://" }), t("Not shown until it has an address.")),
        b.type === "file" && filePicker(t("File"), b.file_id, false, (id) => patch({ file_id: id }, true), t("Not shown until it has a file.")),
        b.type !== "heading" && field(b.type === "text" ? t("Text") : t("Description"), input("text", { rows: b.type === "text" ? 5 : 2, maxLength: 2000 })),
        card && filePicker(t("Image"), b.image_id, true, (id) => patch({ image_id: id }, true)),
        h("div.row", {},
          card && check(t("Large card"), b.featured, (v) => patch({ featured: v })),
          check(t("Visible"), b.visible, (v) => patch({ visible: v }, true))),
        h("div.row", {},
          h("button", { disabled: i === 0, onclick: () => move(i, i - 1) }, t("Move up")),
          h("button", { disabled: i === state.page.blocks.length - 1, onclick: () => move(i, i + 1) }, t("Move down")),
          h("span.spacer"),
          h("button.danger.quiet", { onclick: async () => {
            if (await confirmDialog(t("Delete this block? This cannot be undone."), t("Delete block"))) attempt(async () => (await api("DELETE", `blocks/${b.id}`), reload()));
          } }, t("Delete block"))))));
  });
  box.append(h("div.row.adders", {}, h("span", {}, t("Add:")),
    h("button", { onclick: () => add("link") }, t("Add link")), h("button", { onclick: () => add("file") }, t("Add download")),
    h("button", { onclick: () => add("heading") }, t("Add heading")), h("button", { onclick: () => add("text") }, t("Add text"))));
  return box;
}

// Look

function contrast(a, b) {
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
function lookTab(panel) {
  const { theme } = state.page;
  const colour = (key, label) => field(label, h("input", { type: "color", value: theme[key], onchange: (e) => save({ theme: { [key]: e.target.value } }, true) }));
  const hard = [theme.text, theme.muted].some((c) => contrast(c, theme.background) < 4.5 || contrast(c, theme.surface) < 4.5);
  panel.append(
    filePicker(t("Profile image"), state.page.avatar_id, true, (id) => save({ avatar_id: id }, true)),
    filePicker(t("Banner"), state.page.banner_id, true, (id) => save({ banner_id: id }, true), t("Wide image, shown 3:1.")),
    h("h2", {}, t("Colours")),
    h("div.colours", {}, colour("background", t("Background")), colour("surface", t("Cards")), colour("text", t("Text")), colour("muted", t("Quiet text")), colour("accent", t("Accent"))),
    hard ? h("p.warning", {}, t("The text is hard to read on this background.")) : "",
    field(t("Font"), h("select", { onchange: (e) => save({ theme: { font: e.target.value } }) },
      [["archivo", "Archivo"], ["system", t("System")], ["serif", t("Serif")]].map(([v, l]) => h("option", { value: v, selected: v === theme.font }, l)))));
}

// Settings

function settingsTab(panel) {
  const p = state.page;
  const files = h("ul.files", {}, p.files.map((f) => h("li", {},
    h("a", { href: `/media/${f.id}/${encodeURIComponent(f.name)}`, target: "_blank", rel: "noopener" }, f.name),
    h("span", {}, `${Math.max(1, Math.round(f.size / 1024))} KB`),
    h("button.danger.quiet", { ariaLabel: `${t("Delete")}: ${f.name}`, onclick: async () => {
      if (await confirmDialog(t("Delete this file? Blocks that use it lose it. This cannot be undone."), t("Delete"))) attempt(async () => (await api("DELETE", `files/${f.id}`), openPage(p.id)));
    } }, t("Delete")))));
  panel.append(
    field(t("Title"), pageInput("title", { maxLength: 100, required: true })),
    field(t("Short name"), pageInput("slug", { maxLength: 60, spellcheck: false }), t("Part of the address: a-z, 0-9 and hyphens.")),
    field(t("Host"), pageInput("host", { maxLength: 253, spellcheck: false, placeholder: "links.example.com" }), t("The host name of this page, for example links.example.com. Its DNS must point to this server.")),
    field(t("Language"), h("select", { onchange: (e) => save({ lang: e.target.value }) },
      [["en", "English"], ["hu", "Magyar"]].map(([v, l]) => h("option", { value: v, selected: v === p.lang }, l)))),
    field(t("Description for search engines"), pageInput("description", { rows: 2, maxLength: 300 }), t("Empty: the introduction is used.")),
    check(t("Hide from search engines"), p.noindex, (v) => save({ noindex: v })),
    field(t("Footer"), pageInput("footer", { maxLength: 300 })),
    field(t("Privacy notice"), pageInput("privacy", { rows: 8, maxLength: 30000 }), t("Shown at /privacy, linked in the footer. Empty: no such page.")),
    p.files.length ? h("h2", {}, t("Files")) : "", p.files.length ? files : "",
    h("div.row.end", {}, h("button.danger", { onclick: async () => {
      if (await confirmDialog(t("Delete this page with all its blocks, files and statistics? This cannot be undone."), t("Delete page"))) attempt(async () => (await api("DELETE", `pages/${p.id}`), (state.page = null), loadPages()));
    } }, t("Delete page"))));
}

// Statistics

function statsTab(panel) {
  attempt(async () => {
    const s = await api("GET", `pages/${state.page.id}/stats?days=30`);
    const table = (heads, rows) => h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", { scope: "col" }, x)))),
      h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, String(c)))))));
    panel.append(h("p", {}, t("Last 30 days. Anonymous daily totals.")),
      h("dl.totals", {}, h("div", {}, h("dt", {}, t("Views")), h("dd", {}, String(s.views))), h("div", {}, h("dt", {}, t("Clicks")), h("dd", {}, String(s.clicks)))),
      s.blocks.length ? table([t("Blocks"), t("Clicks")], s.blocks.map((b) => [b.title || t("Untitled"), b.clicks])) : "",
      s.daily.length ? table([t("Day"), t("Views"), t("Clicks")], s.daily.toReversed().map((d) => [d.day, d.views, d.clicks])) : h("p.empty", {}, t("No visits yet.")));
  });
}

// API tokens

async function tokens(created) {
  const list = await api("GET", "tokens");
  const name = h("input", { required: true, maxLength: 60, placeholder: "claude-code" });
  const create = (e) => {
    e.preventDefault();
    attempt(async () => tokens((await api("POST", "tokens", { name: name.value })).token));
  };
  const command = created && `claude mcp add --transport http --scope user waypost "${location.origin}/mcp" --header "Authorization: Bearer ${created}"`;
  const secret = (label, value) => h("div.field", {}, h("span.label", {}, label), h("div.secret", {}, h("code", {}, value),
    h("button", { onclick: (e) => attempt(() => copy(value, e.target.previousElementSibling)) }, t("Copy"))));
  app.replaceChildren(topbar(), h("main.narrow", {},
    h("h1", {}, t("API tokens")),
    h("p", {}, t("A token lets an agent or a script change your pages.")),
    created && h("div.created", {}, h("p", {}, t("Copy it now. It is not shown again.")), secret("Token", created), secret("Claude Code", command)),
    h("form.inline", { onsubmit: create }, field(t("Name"), name), h("button.primary", {}, t("Create token"))),
    list.length > 0 && h("ul.files", {}, list.map((k) => h("li", {}, h("strong", {}, k.name),
      h("span", {}, `${t("Last used")}: ${k.last_used ? new Date(k.last_used).toLocaleString(lang) : t("never")}`),
      h("button.danger.quiet", { ariaLabel: `${t("Delete")}: ${k.name}`, onclick: async () => {
        if (await confirmDialog(t("Delete this token? Agents that use it lose access."), t("Delete"))) attempt(async () => (await api("DELETE", `tokens/${k.id}`), tokens()));
      } }, t("Delete"))))),
    h("button", { onclick: () => attempt(loadPages) }, t("Back to pages"))));
}

start();
