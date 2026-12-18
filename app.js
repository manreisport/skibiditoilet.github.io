// Firebase se carga bajo demanda (import dinámico) para que la página responda al instante.

// Las credenciales de admin se guardan como hash SHA-256 (mismo usuario y clave de siempre).
const ADMIN_USER_HASH = "03d34ae66a17595c8a60cb80b53827b487f42a55aee14add3baebfef61faa10b";
const ADMIN_PASS_HASH = "dc878b5837e0a05157f344b72fc5729fb50d75eb55ac5bf5c77d872e376eee1b";
const LEGACY_LS_KEY = "vinculo_couples_v2";
const DEFAULT_BG_URL = "https://cdn.phototourl.com/anon/2026-12-18-16d394d2-2870-46c4-81dc-24be71b8d497.jpg";

const DB_NAME = "vinculo_db";
const DB_STORE = "couples";
const DB_VERSION = 1;

// Fotos más livianas = carga más rápida (y caben más en un documento de Firestore, límite 1 MB)
const MAX_IMG_DIM = 1280;
const IMG_QUALITY = 0.75;

async function sha256(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- Firebase bajo demanda ---------- */
let fbPromise = null;
function loadFb() {
  if (!fbPromise) {
    fbPromise = import("./firebase.js")
      .then(m => (m.isFirebaseConfigured ? m : null))
      .catch(e => { console.warn("Firebase no disponible, usando modo local:", e); return null; });
  }
  return fbPromise;
}

/* ---------- IndexedDB (caché local y respaldo) ---------- */
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: "code" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
  return dbPromise;
}

function idbRequest(mode, fn) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, mode);
    const req = fn(tx.objectStore(DB_STORE));
    if (mode === "readonly") {
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    } else {
      tx.oncomplete = () => resolve();
      tx.onerror    = () => reject(tx.error);
    }
  }));
}
const idbGetAll = ()     => idbRequest("readonly",  s => s.getAll());
const idbGet    = code   => idbRequest("readonly",  s => s.get(code));
const idbCount  = ()     => idbRequest("readonly",  s => s.count());
const idbPut    = data   => idbRequest("readwrite", s => s.put(data));
const idbDelete = code   => idbRequest("readwrite", s => s.delete(code));
function idbPutMany(list) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    const store = tx.objectStore(DB_STORE);
    list.forEach(d => store.put(d));
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  }));
}

/* ---------- Capa unificada: Firebase si está configurado, si no IndexedDB ---------- */
async function dbGetAll() {
  const m = await loadFb();
  if (m) {
    try {
      const list = await m.fbGetAll();
      if (list) { idbPutMany(list).catch(() => {}); return list; }
    } catch (e) { console.warn("Fallback local:", e); }
  }
  return idbGetAll();
}
async function dbGetFresh(code) {
  const m = await loadFb();
  if (m) {
    try {
      const d = await m.fbGet(code);
      if (d) idbPut(d).catch(() => {});
      return d;
    } catch (e) { console.warn("Fallback local:", e); }
  }
  return idbGet(code);
}
async function dbPut(data) {
  const m = await loadFb();
  let remoteOk = false;
  const remote = m
    ? m.fbPut(data).then(ok => { remoteOk = !!ok; }).catch(e => console.warn("Error guardando en Firebase:", e))
    : null;
  await Promise.all([remote, idbPut(data)]);
  return { configured: !!m, remoteOk };
}
async function dbDelete(code) {
  const m = await loadFb();
  const remote = m ? m.fbDelete(code).catch(e => console.warn("Error eliminando en Firebase:", e)) : null;
  await Promise.all([remote, idbDelete(code)]);
}

/* ---------- Migración y datos iniciales ---------- */
async function migrateFromLocalStorage() {
  try {
    const ls = localStorage.getItem(LEGACY_LS_KEY);
    if (!ls) return;
    const existing = await dbGetAll();
    if (existing.length > 0) return;
    const obj = JSON.parse(ls);
    for (const code in obj) await dbPut(obj[code]);
  } catch (e) { console.warn("Migración fallida:", e); }
}

async function seedIfEmpty() {
  if ((await idbCount()) > 0) return;          // caché local con datos: no hace falta consultar la nube
  const existing = await dbGetAll();
  if (existing.length > 0) return;
  await dbPut({
    code: "LX-7F3A", a: "Ana", b: "Luis", since: "2019-06-14",
    bgUrl: DEFAULT_BG_URL,
    story: "Nos conocimos en una cafetería del centro. Desde entonces no nos hemos soltado la mano.",
    photos: [
      { t: "Primer viaje", d: "2020-08-01", img: "" },
      { t: "Nuestro hogar", d: "2022-03-10", img: "" },
      { t: "Pedida", d: "2024-12-24", img: "" }
    ],
    dedications: [
      { from: "Ana", text: "Gracias por cada día juntos.", date: "2024-06-14" },
      { from: "Luis", text: "Eres mi persona favorita.", date: "2024-06-15" }
    ],
    tune: { title: "Nuestra canción", url: "https://www.youtube.com/" }
  });
}

/* ---------- Fondo dinámico ---------- */
let lastBg = null;
function applyBackground(url) {
  const bgEl = document.getElementById("custom-bg");
  const petals = document.getElementById("petals");
  const finalUrl = (url || DEFAULT_BG_URL || "").trim();
  if (!bgEl || finalUrl === lastBg) return;
  lastBg = finalUrl;
  if (finalUrl) {
    const safeUrl = encodeURI(finalUrl).replace(/"/g, "%22");
    bgEl.style.backgroundImage = `url("${safeUrl}")`;
    bgEl.classList.add("active");
    if (petals) petals.classList.add("dimmed");
  } else {
    bgEl.style.backgroundImage = "";
    bgEl.classList.remove("active");
    if (petals) petals.classList.remove("dimmed");
  }
}

/* ---------- Compresión de imagen (sin pasar por base64 intermedio) ---------- */
async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { throw new Error("No se pudo cargar la imagen"); }
    let w = img.naturalWidth, h = img.naturalHeight;
    if (w > MAX_IMG_DIM || h > MAX_IMG_DIM) {
      if (w >= h) { h = Math.round(h * MAX_IMG_DIM / w); w = MAX_IMG_DIM; }
      else        { w = Math.round(w * MAX_IMG_DIM / h); h = MAX_IMG_DIM; }
    }
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    return c.toDataURL("image/jpeg", IMG_QUALITY);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------- Estado y vistas ---------- */
let currentCouple = null;
let currentCoupleData = null;
let currentSection = null;
let editingPhotos = [];
let adminCache = [];
let unlocked = false;

const views = {
  menu:             document.getElementById("view-menu"),
  "couple-menu":    document.getElementById("view-couple-menu"),
  "couple-section": document.getElementById("view-couple-section"),
  admin:            document.getElementById("view-admin")
};
function show(viewId) {
  Object.values(views).forEach(v => v.classList.remove("active"));
  views[viewId].classList.add("active");
}
function goHome() {
  currentCoupleData = null;
  currentSection = null;
  applyBackground(DEFAULT_BG_URL);
  show("menu");
}

/* ---------- Delegado de clicks ---------- */
document.addEventListener("click", e => {
  if (e.target.id === "lightbox" || e.target.id === "lightboxImg") {
    document.getElementById("lightbox").classList.remove("active");
    return;
  }
  const img = e.target.closest("img[data-lightbox]");
  if (img) {
    document.getElementById("lightboxImg").src = img.src;
    document.getElementById("lightbox").classList.add("active");
    return;
  }

  const delBtn = e.target.closest(".photo-tile .del");
  if (delBtn) {
    e.stopPropagation();
    const idx = Number(delBtn.dataset.idx);
    if (!Number.isNaN(idx)) {
      editingPhotos.splice(idx, 1);
      renderAdminPhotos();
    }
    return;
  }

  const btn = e.target.closest("[data-action], [data-csection]");
  if (!btn) return;

  const csection = btn.dataset.csection;
  if (csection) {
    currentSection = csection;
    renderSection(csection);
    show("couple-section");
    blip();
    return;
  }

  const act = btn.dataset.action;
  if (act === "home") { goHome(); return; }
  if (act === "couple-back") { show("couple-menu"); return; }
  if (["gallery", "tune", "credits"].includes(act)) {
    const msg = document.getElementById("enterMsg");
    msg.textContent = "Ingresa tu código para entrar";
    msg.className = "msg error";
    document.getElementById("enterCode").focus();
    return;
  }
  blip();
});

/* ---------- Login de pareja ---------- */
const enterForm = document.getElementById("enterForm");
enterForm.addEventListener("submit", async e => {
  e.preventDefault();
  const code = document.getElementById("enterCode").value.trim().toUpperCase();
  const msg = document.getElementById("enterMsg");
  if (!code) { msg.textContent = "Escribe tu código"; msg.className = "msg error"; return; }

  await ready;

  // Primero la copia local (instantánea); la nube se revisa en segundo plano.
  let c = null, cached = false;
  try { c = await idbGet(code); cached = !!c; } catch {}
  if (!c) c = await dbGetFresh(code);

  if (!c) {
    msg.textContent = "No encontramos ese vínculo"; msg.className = "msg error";
    blip(220);
    return;
  }

  currentCoupleData = c;
  msg.textContent = "¡Bienvenidos!"; msg.className = "msg ok";
  renderCoupleMenu(c);
  applyBackground(c.bgUrl);
  setTimeout(() => {
    show("couple-menu");
    document.getElementById("enterCode").value = "";
    msg.textContent = "";
  }, 220);
  blip(880);
  if (cached) revalidate(code, c);
});

async function revalidate(code, local) {
  const m = await loadFb();
  if (!m) return;
  try {
    const remote = await m.fbGet(code);
    const stillHere = currentCoupleData && currentCoupleData.code === code;
    if (!remote) {
      await idbDelete(code).catch(() => {});
      if (stillHere) goHome();
      return;
    }
    if (JSON.stringify(remote) !== JSON.stringify(local)) {
      idbPut(remote).catch(() => {});
      if (stillHere) {
        currentCoupleData = remote;
        renderCoupleMenu(remote);
        applyBackground(remote.bgUrl);
        if (views["couple-section"].classList.contains("active") && currentSection) {
          renderSection(currentSection);
        }
      }
    }
  } catch (e) { console.warn("No se pudo actualizar desde Firebase:", e); }
}

function renderCoupleMenu(c) {
  document.getElementById("cmNames").textContent = `${c.a} & ${c.b}`;
  document.getElementById("cmCode").textContent = `Código ${c.code}`;
  let days = 0;
  if (c.since) {
    days = Math.max(0, Math.floor((Date.now() - new Date(c.since)) / 86400000));
  }
  document.getElementById("cmCounter").textContent =
    c.since ? `${days.toLocaleString("es")} ${days === 1 ? "día" : "días"} juntos` : "Sin fecha de inicio";
}

function renderSection(section) {
  const c = currentCoupleData;
  if (!c) return;
  document.getElementById("csNames").textContent = `${c.a} & ${c.b}`;
  const content = document.getElementById("csContent");
  const frag = document.createDocumentFragment();

  const title = document.createElement("h3");
  title.className = "section-title";

  if (section === "photos") {
    const photosWithImg = (c.photos || []).filter(p => p.img);
    title.textContent = `Galería de fotos (${photosWithImg.length})`;
    frag.appendChild(title);
    const grid = document.createElement("div");
    grid.className = "memories";
    if (photosWithImg.length === 0) {
      grid.innerHTML = `<div class="memory"><div class="mt">Aún no hay fotos</div></div>`;
    } else {
      photosWithImg.forEach((p, idx) => {
        const d = document.createElement("div");
        d.className = "memory";
        d.style.animationDelay = `${Math.min(idx, 8) * 0.04}s`;
        d.innerHTML =
          `<div class="mt">${escapeHtml(p.t || "Recuerdo")}</div>
           <div class="md">${escapeHtml(p.d || "")}</div>
           <img src="${escapeAttr(p.img)}" alt="" loading="lazy" decoding="async" data-lightbox>`;
        grid.appendChild(d);
      });
    }
    frag.appendChild(grid);
  }

  if (section === "dedications") {
    title.textContent = "Dedicatorias";
    frag.appendChild(title);
    if ((c.dedications || []).length === 0) {
      const b = document.createElement("div");
      b.className = "block";
      b.innerHTML = `<p>Aún no hay dedicatorias.</p>`;
      frag.appendChild(b);
    } else {
      c.dedications.forEach((dd, idx) => {
        const b = document.createElement("div");
        b.className = "block dedication";
        b.style.animationDelay = `${Math.min(idx, 8) * 0.05}s`;
        b.innerHTML =
          `<div class="ded-from">${escapeHtml(dd.from || "Anónimo")}${dd.date ? ` · ${escapeHtml(dd.date)}` : ""}</div>
           <p>${escapeHtml(dd.text || "")}</p>`;
        frag.appendChild(b);
      });
    }
  }

  if (section === "story") {
    title.textContent = "Nuestra historia";
    frag.appendChild(title);
    const b = document.createElement("div");
    b.className = "block";
    b.innerHTML = `<p>${escapeHtml(c.story || "—")}</p>`;
    frag.appendChild(b);
  }

  if (section === "tune") {
    title.textContent = "Sintonía";
    frag.appendChild(title);
    const b = document.createElement("div");
    b.className = "block tune-card";
    if (c.tune && (c.tune.title || c.tune.url)) {
      b.innerHTML =
        `${c.tune.title ? `<div class="tune-title">${escapeHtml(c.tune.title)}</div>` : ""}
         ${c.tune.url ? `<a class="btn btn-glow" href="${escapeAttr(c.tune.url)}" target="_blank" rel="noopener">Reproducir ♪</a>` : ""}`;
    } else {
      b.innerHTML = `<p>Aún no hay una sintonía.</p>`;
    }
    frag.appendChild(b);
  }

  content.replaceChildren(frag);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}
function escapeAttr(s) { return escapeHtml(s); }

/* ---------- Admin ---------- */
const adminCornerBtn = document.getElementById("adminCornerBtn");
const gate = document.getElementById("adminGate");
const gateForm = document.getElementById("gateForm");

adminCornerBtn.addEventListener("click", () => {
  if (unlocked) { openAdmin(); return; }
  openGate();
});

function openGate() {
  document.getElementById("gateMsg").textContent = "";
  gate.classList.add("active");
  setTimeout(() => document.getElementById("gateUser").focus(), 100);
  blip(1320);
}
document.getElementById("gateCancel").addEventListener("click", () => gate.classList.remove("active"));

gateForm.addEventListener("submit", async e => {
  e.preventDefault();
  const user = document.getElementById("gateUser").value;
  const pass = document.getElementById("gatePass").value;
  const msg = document.getElementById("gateMsg");
  const [uHash, pHash] = await Promise.all([sha256(user), sha256(pass)]);

  if (uHash === ADMIN_USER_HASH && pHash === ADMIN_PASS_HASH) {
    unlocked = true;
    gate.classList.remove("active");
    document.getElementById("gateUser").value = "";
    document.getElementById("gatePass").value = "";
    openAdmin();
    blip(1760);
  } else {
    msg.textContent = "Usuario o clave incorrectos";
    msg.className = "msg error";
    blip(220);
  }
});

const adminList     = document.getElementById("adminList");
const coupleForm    = document.getElementById("coupleForm");
const fCode         = document.getElementById("fCode");
const fSince        = document.getElementById("fSince");
const fA            = document.getElementById("fA");
const fB            = document.getElementById("fB");
const fBgUrl        = document.getElementById("fBgUrl");
const fStory        = document.getElementById("fStory");
const fDedications  = document.getElementById("fDedications");
const fTuneTitle    = document.getElementById("fTuneTitle");
const fTuneUrl      = document.getElementById("fTuneUrl");
const adminMsg      = document.getElementById("adminMsg");
const adminPhotosEl = document.getElementById("adminPhotos");
const photoCountEl  = document.getElementById("photoCount");
const photoFile     = document.getElementById("photoFile");
const photoUrl      = document.getElementById("photoUrl");

function openAdmin() {
  if (!unlocked) { openGate(); return; }
  show("admin");
  clearForm(true);   // carga la lista una sola vez
}

async function renderAdminList(refetch = true) {
  if (refetch) adminCache = await dbGetAll();
  const all = [...adminCache].sort((x, y) => x.code.localeCompare(y.code));
  if (all.length === 0) {
    adminList.innerHTML = `<div class="admin-item"><span class="who">Aún no hay vínculos</span></div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  all.forEach(c => {
    const item = document.createElement("div");
    item.className = "admin-item" + (currentCouple === c.code ? " selected" : "");
    item.innerHTML = `<span class="code">${escapeHtml(c.code)}</span>
                      <span class="who">${escapeHtml(c.a || "")} & ${escapeHtml(c.b || "")} · ${(c.photos || []).filter(p => p.img).length} fotos</span>`;
    item.addEventListener("click", () => {
      currentCouple = c.code;
      renderAdminList(false);
      fillForm(c);
    });
    frag.appendChild(item);
  });
  adminList.replaceChildren(frag);
}

function fillForm(c) {
  fCode.value        = c.code || "";
  fSince.value       = c.since || "";
  fA.value           = c.a || "";
  fB.value           = c.b || "";
  fBgUrl.value       = c.bgUrl || "";
  fStory.value       = c.story || "";
  fDedications.value = (c.dedications || []).map(d => `${d.from || ""} | ${d.text || ""} | ${d.date || ""}`).join("\n");
  fTuneTitle.value   = (c.tune && c.tune.title) || "";
  fTuneUrl.value     = (c.tune && c.tune.url) || "";
  fCode.disabled     = true;
  editingPhotos      = (c.photos || []).map(p => ({ ...p }));
  renderAdminPhotos();
  adminMsg.textContent = "";
}

function clearForm(refetch = false) {
  currentCouple = null;
  coupleForm.reset();
  fCode.disabled = false;
  if (fBgUrl) fBgUrl.value = "";
  editingPhotos = [];
  renderAdminPhotos();
  adminMsg.textContent = "";
  renderAdminList(refetch);
}

function renderAdminPhotos() {
  const withImg = editingPhotos.filter(p => p.img);
  photoCountEl.textContent = `${withImg.length} foto${withImg.length === 1 ? "" : "s"}`;
  if (editingPhotos.length === 0) {
    const empty = document.createElement("div");
    empty.className = "photo-tile empty";
    empty.textContent = "Sin fotos";
    adminPhotosEl.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  editingPhotos.forEach((p, idx) => {
    const tile = document.createElement("div");
    tile.className = "photo-tile";
    const img = p.img
      ? `<img src="${escapeAttr(p.img)}" alt="" loading="lazy" decoding="async">`
      : `<div class="noimg">Sin imagen</div>`;
    tile.innerHTML = `${img}
                      <button type="button" class="del" data-idx="${idx}" title="Eliminar">×</button>
                      <div class="lbl">${escapeHtml(p.t || "Foto")}</div>`;
    frag.appendChild(tile);
  });
  adminPhotosEl.replaceChildren(frag);
}

document.getElementById("newCoupleBtn").addEventListener("click", () => {
  clearForm(false);
  fCode.focus();
  blip();
});

document.getElementById("uploadPhotosBtn").addEventListener("click", () => photoFile.click());

photoFile.addEventListener("change", async e => {
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;

  adminMsg.textContent = `Procesando 0/${files.length}...`;
  adminMsg.className = "msg info";

  let ok = 0, fail = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    adminMsg.textContent = `Procesando ${i + 1}/${files.length} · ${file.name}`;
    try {
      const dataUrl = await compressImage(file);
      const title = file.name.replace(/\.[^.]+$/, "");
      editingPhotos.push({ t: title, d: "", img: dataUrl });
      ok++;
    } catch (err) {
      console.warn("Error con", file.name, err);
      fail++;
    }
  }
  renderAdminPhotos();
  adminMsg.textContent = `${ok} foto${ok === 1 ? "" : "s"} añadida${ok === 1 ? "" : "s"}${fail ? ` · ${fail} fallaron` : ""}`;
  adminMsg.className = fail ? "msg error" : "msg ok";
  e.target.value = "";
  blip(880);
});

document.getElementById("addUrlPhotoBtn").addEventListener("click", () => {
  const url = photoUrl.value.trim();
  if (!url) {
    adminMsg.textContent = "Pega una URL primero";
    adminMsg.className = "msg error";
    return;
  }
  let title = "Foto";
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop() || "";
    if (seg) title = decodeURIComponent(seg).replace(/\.[^.]+$/, "");
  } catch {}
  editingPhotos.push({ t: title, d: "", img: url });
  photoUrl.value = "";
  renderAdminPhotos();
  adminMsg.textContent = "Foto por URL añadida";
  adminMsg.className = "msg ok";
});

coupleForm.addEventListener("submit", async e => {
  e.preventDefault();
  const code = fCode.value.trim().toUpperCase();
  if (!code) { adminMsg.textContent = "El código es obligatorio"; adminMsg.className = "msg error"; return; }

  const isNew = !adminCache.some(c => c.code === code);
  if (isNew && currentCouple) {
    adminMsg.textContent = "No se puede cambiar el código"; adminMsg.className = "msg error"; return;
  }

  const dedications = fDedications.value.split("\n").map(line => {
    const parts = line.split("|").map(s => s.trim());
    if (!parts[0] && !parts[1]) return null;
    return { from: parts[0] || "", text: parts[1] || "", date: parts[2] || "" };
  }).filter(Boolean);

  const tune = (fTuneTitle.value.trim() || fTuneUrl.value.trim())
    ? { title: fTuneTitle.value.trim(), url: fTuneUrl.value.trim() }
    : null;

  const data = {
    code,
    a: fA.value.trim(),
    b: fB.value.trim(),
    since: fSince.value,
    bgUrl: (fBgUrl.value || "").trim(),
    story: fStory.value.trim(),
    photos: editingPhotos.map(p => ({ t: p.t || "", d: p.d || "", img: p.img || "" })),
    dedications,
    tune
  };

  try {
    const res = await dbPut(data);
    adminMsg.textContent = !res.configured
      ? "Vínculo guardado (local)"
      : res.remoteOk
        ? "Vínculo guardado en Firebase"
        : "Guardado en este dispositivo; Firebase no respondió";
    adminMsg.className = res.configured && !res.remoteOk ? "msg error" : "msg ok";
    currentCouple = code;
    fCode.disabled = true;
    adminCache = adminCache.filter(c => c.code !== code).concat(data);
    renderAdminList(false);
    blip(880);
  } catch (err) {
    adminMsg.textContent = "No se pudo guardar";
    adminMsg.className = "msg error";
    console.error(err);
  }
});

document.getElementById("deleteCoupleBtn").addEventListener("click", async () => {
  if (!currentCouple) { adminMsg.textContent = "No hay nada seleccionado"; adminMsg.className = "msg error"; return; }
  if (!confirm(`¿Eliminar el vínculo ${currentCouple}?`)) return;
  const code = currentCouple;
  await dbDelete(code);
  adminCache = adminCache.filter(c => c.code !== code);
  clearForm(false);
  adminMsg.textContent = "Vínculo eliminado"; adminMsg.className = "msg ok";
  blip(220);
});

/* ---------- Corazones flotantes (CSS puro, sin dibujar en cada frame) ---------- */
function buildHearts() {
  const host = document.getElementById("petals");
  if (!host || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const n = innerWidth < 640 ? 7 : 13;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    const s = document.createElement("span");
    s.textContent = "♥";
    s.style.cssText =
      `left:${(Math.random() * 100).toFixed(1)}%;` +
      `font-size:${(10 + Math.random() * 18).toFixed(0)}px;` +
      `animation-duration:${(16 + Math.random() * 16).toFixed(1)}s;` +
      `animation-delay:-${(Math.random() * 24).toFixed(1)}s`;
    frag.appendChild(s);
  }
  host.appendChild(frag);
}
if ("requestIdleCallback" in window) requestIdleCallback(buildHearts, { timeout: 800 });
else setTimeout(buildHearts, 200);

document.addEventListener("visibilitychange", () => {
  document.documentElement.classList.toggle("paused", document.hidden);
});

/* ---------- Sonido suave ---------- */
let audioCtx = null;
function blip(freq = 660) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = "sine"; o.frequency.value = freq;
    g.gain.value = 0.0001;
    o.connect(g).connect(audioCtx.destination);
    const now = audioCtx.currentTime;
    g.gain.exponentialRampToValueAtTime(0.05, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    o.start(now); o.stop(now + 0.13);
  } catch {}
}

/* ---------- Arranque: la interfaz ya está lista, esto corre en segundo plano ---------- */
applyBackground(DEFAULT_BG_URL);
const ready = (async () => {
  loadFb();                               // empieza a descargar Firebase sin bloquear nada
  await migrateFromLocalStorage();
  await seedIfEmpty();
})().catch(e => console.warn("Arranque:", e));
