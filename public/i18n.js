const HU = {
  "User name": "Felhasználónév", "Password": "Jelszó", "Log in": "Belépés", "Log out": "Kilépés",
  "Create your account": "Fiók létrehozása", "Create account": "Fiók létrehozása", "Setup code": "Telepítési kód",
  "The code is in the server log.": "A kód a szerver naplójában van.", "At least 12 characters.": "Legalább 12 karakter.",
  "Page": "Oldal", "New page": "Új oldal", "API tokens": "API-tokenek", "Open page": "Oldal megnyitása",
  "Content": "Tartalom", "Look": "Kinézet", "Settings": "Beállítások", "Statistics": "Statisztika",
  "Title": "Cím", "Short name": "Rövid név", "Part of the address: a-z, 0-9 and hyphens.": "A cím része: a-z, 0-9 és kötőjel.",
  "Create page": "Oldal létrehozása", "Cancel": "Mégse", "No pages yet": "Még nincs oldal",
  "Make a page for your first channel. It stays hidden until you publish it.": "Készíts oldalt az első csatornádnak. Rejtve marad, amíg közzé nem teszed.",
  "Introduction": "Bemutatkozás", "Social links": "Közösségi linkek", "Label": "Felirat", "Address": "Cím (URL)",
  "Add social link": "Közösségi link hozzáadása", "Remove": "Eltávolítás",
  "Blocks": "Blokkok", "Add link": "Link", "Add download": "Letöltés", "Add heading": "Címsor", "Add text": "Szöveg", "Add:": "Hozzáadás:",
  "link": "link", "file": "letöltés", "heading": "címsor", "text": "szöveg",
  "This page is empty. Add a link or a download.": "Az oldal üres. Adj hozzá egy linket vagy egy letöltést.",
  "Untitled": "Cím nélkül", "hidden": "rejtett", "Description": "Leírás", "Text": "Szöveg", "File": "Fájl", "Image": "Kép",
  "Large card": "Nagy kártya", "Visible": "Látható", "Move up": "Feljebb", "Move down": "Lejjebb", "Delete block": "Blokk törlése",
  "Choose file": "Fájl választása", "Replace": "Csere", "Uploaded before": "Korábban feltöltött", "None": "Nincs", "Uploading": "Feltöltés",
  "Not shown until it has a file.": "Fájl nélkül nem jelenik meg.", "Not shown until it has an address.": "Cím (URL) nélkül nem jelenik meg.",
  "Profile image": "Profilkép", "Banner": "Fejléckép", "Wide image, shown 3:1.": "Széles kép, 3:1 arányban jelenik meg.",
  "Background": "Háttér", "Cards": "Kártyák", "Quiet text": "Halvány szöveg", "Accent": "Kiemelő szín", "Font": "Betűtípus", "Colours": "Színek",
  "System": "Rendszer", "Serif": "Talpas",
  "The text is hard to read on this background.": "A szöveg nehezen olvasható ezen a háttéren.",
  "Published": "Közzétéve", "Not published": "Nincs közzétéve", "Publish": "Közzététel", "Unpublish": "Elrejtés",
  "Host": "Hoszt", "The host name of this page, for example links.example.com. Its DNS must point to this server.": "Az oldal hosztneve, például links.example.com. A DNS-ének erre a szerverre kell mutatnia.",
  "Language": "Nyelv", "Description for search engines": "Leírás a keresőknek", "Empty: the introduction is used.": "Üresen a bemutatkozás jelenik meg.",
  "Footer": "Lábléc", "Privacy notice": "Adatvédelmi tájékoztató", "Shown at /privacy, linked in the footer. Empty: no such page.": "A /privacy címen jelenik meg, a láblécből linkelve. Üresen nincs ilyen oldal.",
  "Hide from search engines": "Rejtés a keresők elől", "Delete page": "Oldal törlése",
  "Views": "Megtekintés", "Clicks": "Kattintás", "Last 30 days. Anonymous daily totals.": "Utolsó 30 nap. Névtelen napi összesítés.", "Day": "Nap",
  "No visits yet.": "Még nincs látogatás.", "Files": "Fájlok", "Delete": "Törlés",
  "Delete this page with all its blocks, files and statistics? This cannot be undone.": "Törlöd az oldalt az összes blokkjával, fájljával és statisztikájával együtt? Ez nem vonható vissza.",
  "Delete this block? This cannot be undone.": "Törlöd ezt a blokkot? Ez nem vonható vissza.",
  "Delete this file? Blocks that use it lose it. This cannot be undone.": "Törlöd ezt a fájlt? A blokkokból is eltűnik. Ez nem vonható vissza.",
  "Delete this token? Agents that use it lose access.": "Törlöd ezt a tokent? Az ezt használó agentek elvesztik a hozzáférést.",
  "A token lets an agent or a script change your pages.": "A tokennel egy agent vagy egy script módosíthatja az oldalaidat.",
  "Name": "Név", "Create token": "Token létrehozása", "Last used": "Utoljára használva", "never": "soha", "Back to pages": "Vissza az oldalakhoz",
  "Copy it now. It is not shown again.": "Másold ki most, többet nem jelenik meg.", "Copy": "Másolás", "Copied": "Kimásolva",
  "Saved": "Mentve", "Preview": "Előnézet", "No connection to the server": "Nincs kapcsolat a szerverrel",
};
const saved = localStorage.getItem("lang");
export const lang = saved ?? (navigator.language.startsWith("hu") ? "hu" : "en");
export const t = (s) => (lang === "hu" ? HU[s] ?? s : s);
export function setLang(value) {
  localStorage.setItem("lang", value);
  location.reload();
}
document.documentElement.lang = lang;
