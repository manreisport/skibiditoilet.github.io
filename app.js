import { isFirebaseConfigured, fbGetAll, fbGet, fbPut, fbDelete } from "./firebase.js";

const ADMIN_USER = "vk950";
const ADMIN_PASS = "asthshgsahws5aergaehaeth25434386";
const LEGACY_LS_KEY = "vinculo_couples_v2";
const DEFAULT_BG_URL = "https://cdn.phototourl.com/anon/2026-12-18-16d394d2-2870-46c4-81dc-24be71b8d497.jpg";

const DB_NAME = "vinculo_db";
const DB_STORE = "couples";
const DB_VERSION = 1;

const MAX_IMG_DIM = 1600;
const IMG_QUALITY = 0.8;

/* ---------- Hash SHA-256 ---------- */
async function sha256(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
let ADMIN_USER_HASH = null, ADMIN_PASS_HASH = null;

/* ---------- IndexedDB (respaldo local cuando Firebase aún no está configurado) ---------- */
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

async function idbGetAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readonly");
    const req = tx.objectStore(DB_STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}
async function idbGet(code) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readonly");
    const req = tx.objectStore(DB_STORE).get(code);
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}
async function idbPut(data) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(data);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}
async function idbDelete(code) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).delete(code);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

/* ---------- Capa unificada: usa Firebase si está configurado, si no IndexedDB ---------- */
async function dbGetAll() {
  if (isFirebaseConfigured) {
    try { return await fbGetAll(); } catch (e) { console.warn("Fallback local:", e); }
  }
  return idbGetAll();
}
async function dbGet(code) {
  if (isFirebaseConfigured) {
    try { return await fbGet(code); } catch (e) { console.warn("Fallback local:", e); }
  }
  return idbGet(code);
}
async function dbPut(data) {
  if (isFirebaseConfigured) {
    try { await fbPut(data); } catch (e) { console.warn("Error guardando en Firebase:", e); }
  }
  return idbPut(data);
}
async function dbDelete(code) {
  if (isFirebaseConfigured) {
    try { await fbDelete(code); } catch (e) { console.warn("Error eliminando en Firebase:", e); }
  }
  return idbDelete(code);
}

/* ---------- Migración & Seed ---------- */
async function migrateFromLocalStorage() {
  try {
    const ls = localStorage.getItem(LEGACY_LS_KEY);
    if (!ls) return;
    const existing = await dbGetAll();
    if (existing.length > 0) return;
    const obj = JSON.parse(ls);
    for (const code in obj) {
      await dbPut(obj[code]);
    }
  } catch (e) { console.warn("Migración fallida:", e); }
}

async function seedIfEmpty() {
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
function applyBackground(url) {
  const bgEl = document.getElementById("custom-bg");
  const starsEl = document.getElementById("stars");
  const finalUrl = (url || DEFAULT_BG_URL || "").trim();
  if (!bgEl) return;
  if (finalUrl) {
    const safeUrl = encodeURI(finalUrl).replace(/"/g, "%22");
    bgEl.style.backgroundImage = `url("${safeUrl}")`;
    bgEl.classList.add("active");
    if (starsEl) starsEl.classList.add("dimmed");
  } else {
    bgEl.style.backgroundImage = "";
    bgEl.classList.remove("active");
    if (starsEl) starsEl.classList.remove("dimmed");
  }
}

/* ---------- Compresión de imagen ---------- */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > MAX_IMG_DIM || h > MAX_IMG_DIM) {
          if (w >= h) { h = Math.round(h * MAX_IMG_DIM / w); w = MAX_IMG_DIM; }
          else        { w = Math.round(w * MAX_IMG_DIM / h); h = MAX_IMG_DIM; }
        }
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, w, h);
        try { resolve(c.toDataURL("image/jpeg", IMG_QUALITY)); }
        catch (err) { reject(err); }
      };
      img.onerror = () => reject(new Error("No se pudo cargar la imagen"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/* ---------- Estado y vistas ---------- */
let currentCouple = null;
let currentCoupleData = null;
let editingPhotos = [];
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
    renderSection(csection);
    show("couple-section");
    blip();
    return;
  }

  const act = btn.dataset.action;
  if (act === "home") {
    currentCoupleData = null;
    applyBackground(DEFAULT_BG_URL);
    show("menu");
    return;
  }
  if (act === "couple-back") { show("couple-menu"); return; }
  if (["gallery", "tune", "credits"].includes(act)) {
    const msg = document.getElementById("enterMsg");
    msg.textContent = "▸ INGRESA TU CÓDIGO PARA ACCEDER";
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
  if (!code) { msg.textContent = "▸ CÓDIGO REQUERIDO"; msg.className = "msg error"; return; }

  const c = await dbGet(code);
  if (!c) {
    msg.textContent = "▸ VÍNCULO NO ENCONTRADO"; msg.className = "msg error";
    blip(220);
    return;
  }

  currentCoupleData = c;
  msg.textContent = "▸ ENLACE ESTABLECIDO"; msg.className = "msg ok";
  renderCoupleMenu(c);
  applyBackground(c.bgUrl);
  setTimeout(() => {
    show("couple-menu");
    document.getElementById("enterCode").value = "";
    msg.textContent = "";
  }, 350);
  blip(880);
});

function renderCoupleMenu(c) {
  document.getElementById("cmNames").textContent = `${c.a} & ${c.b}`;
  document.getElementById("cmCode").textContent = `CÓDIGO · ${c.code}`;
  let days = 0;
  if (c.since) {
    days = Math.max(0, Math.floor((Date.now() - new Date(c.since)) / 86400000));
  }
  document.getElementById("cmCounter").textContent =
    c.since ? `▸ ${days.toLocaleString("es")} DÍAS ENLAZADOS` : "▸ ENLACE SIN FECHA";
}

function renderSection(section) {
  const c = currentCoupleData;
  if (!c) return;
  document.getElementById("csNames").textContent = `${c.a} & ${c.b}`;
  const content = document.getElementById("csContent");
  content.innerHTML = "";

  const title = document.createElement("h3");
  title.className = "section-title";

  if (section === "photos") {
    title.textContent = `▸ GALERÍA DE FOTOS (${(c.photos || []).filter(p => p.img).length})`;
    content.appendChild(title);
    const grid = document.createElement("div");
    grid.className = "memories";
    const photosWithImg = (c.photos || []).filter(p => p.img);
    if (photosWithImg.length === 0) {
      grid.innerHTML = `<div class="memory"><div class="mt">Sin fotos aún</div></div>`;
    } else {
      photosWithImg.forEach((p, idx) => {
        const d = document.createElement("div");
        d.className = "memory";
        d.style.animationDelay = `${idx * 0.08}s`;
        d.innerHTML =
          `<div class="mt">${escapeHtml(p.t || "Recuerdo")}</div>
           <div class="md">${escapeHtml(p.d || "")}</div>
           <img src="${escapeAttr(p.img)}" alt="" data-lightbox>`;
        grid.appendChild(d);
      });
    }
    content.appendChild(grid);
  }

  if (section === "dedications") {
    title.textContent = "▸ DEDICATORIAS";
    content.appendChild(title);
    if ((c.dedications || []).length === 0) {
      const b = document.createElement("div");
      b.className = "block";
      b.innerHTML = `<p>Sin dedicatorias aún.</p>`;
      content.appendChild(b);
    } else {
      c.dedications.forEach((dd, idx) => {
        const b = document.createElement("div");
        b.className = "block dedication";
        b.style.animationDelay = `${idx * 0.1}s`;
        b.innerHTML =
          `<div class="ded-from">— ${escapeHtml(dd.from || "Anónimo")}${dd.date ? ` · ${escapeHtml(dd.date)}` : ""}</div>
           <p>${escapeHtml(dd.text || "")}</p>`;
        content.appendChild(b);
      });
    }
  }

  if (section === "story") {
    title.textContent = "▸ NUESTRA HISTORIA";
    content.appendChild(title);
    const b = document.createElement("div");
    b.className = "block";
    b.innerHTML = `<p>${escapeHtml(c.story || "—")}</p>`;
    content.appendChild(b);
  }

  if (section === "tune") {
    title.textContent = "▸ SINTONÍA";
    content.appendChild(title);
    const b = document.createElement("div");
    b.className = "block tune-card";
    if (c.tune && (c.tune.title || c.tune.url)) {
      b.innerHTML =
        `${c.tune.title ? `<div class="tune-title">${escapeHtml(c.tune.title)}</div>` : ""}
         ${c.tune.url ? `<a class="btn btn-glow" href="${escapeAttr(c.tune.url)}" target="_blank" rel="noopener">▶ REPRODUCIR</a>` : ""}`;
    } else {
      b.innerHTML = `<p>Sin sintonía configurada.</p>`;
    }
    content.appendChild(b);
  }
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
  const uHash = await sha256(user);
  const pHash = await sha256(pass);

  if (uHash === ADMIN_USER_HASH && pHash === ADMIN_PASS_HASH) {
    unlocked = true;
    gate.classList.remove("active");
    document.getElementById("gateUser").value = "";
    document.getElementById("gatePass").value = "";
    openAdmin();
    blip(1760);
  } else {
    msg.textContent = "▸ ACCESO DENEGADO";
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

async function openAdmin() {
  if (!unlocked) { openGate(); return; }
  show("admin");
  await renderAdminList();
  clearForm();
}

async function renderAdminList() {
  const all = await dbGetAll();
  all.sort((x, y) => x.code.localeCompare(y.code));
  adminList.innerHTML = "";
  if (all.length === 0) {
    adminList.innerHTML = `<div class="admin-item"><span class="who">Sin vínculos registrados</span></div>`;
    return;
  }
  all.forEach(c => {
    const item = document.createElement("div");
    item.className = "admin-item" + (currentCouple === c.code ? " selected" : "");
    item.innerHTML = `<span class="code">${escapeHtml(c.code)}</span>
                      <span class="who">${escapeHtml(c.a || "")} & ${escapeHtml(c.b || "")} · ${(c.photos || []).filter(p => p.img).length} fotos</span>`;
    item.addEventListener("click", async () => {
      currentCouple = c.code;
      await renderAdminList();
      fillForm(c);
    });
    adminList.appendChild(item);
  });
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

function clearForm() {
  currentCouple = null;
  coupleForm.reset();
  fCode.disabled = false;
  if (fBgUrl) fBgUrl.value = "";
  editingPhotos = [];
  renderAdminPhotos();
  adminMsg.textContent = "";
  renderAdminList();
}

function renderAdminPhotos() {
  const withImg = editingPhotos.filter(p => p.img);
  photoCountEl.textContent = `${withImg.length} foto${withImg.length === 1 ? "" : "s"}`;
  adminPhotosEl.innerHTML = "";
  if (editingPhotos.length === 0) {
    const empty = document.createElement("div");
    empty.className = "photo-tile empty";
    empty.textContent = "SIN FOTOS";
    adminPhotosEl.appendChild(empty);
    return;
  }
  editingPhotos.forEach((p, idx) => {
    const tile = document.createElement("div");
    tile.className = "photo-tile";
    const img = p.img
      ? `<img src="${escapeAttr(p.img)}" alt="">`
      : `<div style="display:flex;align-items:center;justify-content:center;height:100%;font-size:10px;color:var(--cyan-dim)">SIN IMAGEN</div>`;
    tile.innerHTML = `${img}
                      <button type="button" class="del" data-idx="${idx}" title="Eliminar">×</button>
                      <div class="lbl">${escapeHtml(p.t || "Foto")}</div>`;
    adminPhotosEl.appendChild(tile);
  });
}

document.getElementById("newCoupleBtn").addEventListener("click", () => {
  clearForm();
  fCode.focus();
  blip();
});

document.getElementById("uploadPhotosBtn").addEventListener("click", () => photoFile.click());

photoFile.addEventListener("change", async e => {
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;

  adminMsg.textContent = `▸ PROCESANDO 0/${files.length}...`;
  adminMsg.className = "msg info";

  let ok = 0, fail = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    adminMsg.textContent = `▸ PROCESANDO ${i + 1}/${files.length} · ${file.name}`;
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
  adminMsg.textContent = `▸ ${ok} FOTO${ok === 1 ? "" : "S"} AÑADIDA${ok === 1 ? "" : "S"}${fail ? ` · ${fail} FALLÓ` : ""}`;
  adminMsg.className = fail ? "msg error" : "msg ok";
  e.target.value = "";
  blip(880);
});

document.getElementById("addUrlPhotoBtn").addEventListener("click", () => {
  const url = photoUrl.value.trim();
  if (!url) {
    adminMsg.textContent = "▸ PEGA UNA URL PRIMERO";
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
  adminMsg.textContent = "▸ FOTO POR URL AÑADIDA";
  adminMsg.className = "msg ok";
});

coupleForm.addEventListener("submit", async e => {
  e.preventDefault();
  const code = fCode.value.trim().toUpperCase();
  if (!code) { adminMsg.textContent = "▸ CÓDIGO OBLIGATORIO"; adminMsg.className = "msg error"; return; }

  const existing = await dbGet(code);
  const isNew = !existing;
  if (isNew && currentCouple) {
    adminMsg.textContent = "▸ NO SE PUEDE CAMBIAR EL CÓDIGO"; adminMsg.className = "msg error"; return;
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
    await dbPut(data);
    adminMsg.textContent = isFirebaseConfigured ? "▸ VÍNCULO GUARDADO EN FIREBASE" : "▸ VÍNCULO GUARDADO (LOCAL)";
    adminMsg.className = "msg ok";
    currentCouple = code;
    fCode.disabled = true;
    await renderAdminList();
    blip(880);
  } catch (err) {
    adminMsg.textContent = "▸ ERROR AL GUARDAR";
    adminMsg.className = "msg error";
    console.error(err);
  }
});

document.getElementById("deleteCoupleBtn").addEventListener("click", async () => {
  if (!currentCouple) { adminMsg.textContent = "▸ NADA SELECCIONADO"; adminMsg.className = "msg error"; return; }
  if (!confirm(`¿Eliminar el vínculo ${currentCouple}?`)) return;
  await dbDelete(currentCouple);
  clearForm();
  adminMsg.textContent = "▸ VÍNCULO ELIMINADO"; adminMsg.className = "msg ok";
  blip(220);
});

/* ---------- Canvas de estrellas y partículas flotantes ---------- */
const canvas = document.getElementById("stars");
const ctx = canvas.getContext("2d");
let stars = [], shooting = [], mouseX = 0, mouseY = 0;

function resize() {
  canvas.width = window.innerWidth * devicePixelRatio;
  canvas.height = window.innerHeight * devicePixelRatio;
  canvas.style.width = window.innerWidth + "px";
  canvas.style.height = window.innerHeight + "px";
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  buildStars();
}
function buildStars() {
  const count = Math.floor((window.innerWidth * window.innerHeight) / 5500);
  stars = Array.from({ length: count }, () => ({
    x: Math.random() * window.innerWidth,
    y: Math.random() * window.innerHeight,
    z: Math.random() * 0.8 + 0.2,
    r: Math.random() * 1.5 + 0.25,
    tw: Math.random() * Math.PI * 2,
    vy: -(Math.random() * 0.12 + 0.03)
  }));
}
function spawnShootingStar() {
  shooting.push({
    x: Math.random() * window.innerWidth * 0.8,
    y: Math.random() * window.innerHeight * 0.35,
    vx: 6 + Math.random() * 5,
    vy: 2.5 + Math.random() * 2.5,
    life: 1
  });
}
window.addEventListener("resize", resize);
window.addEventListener("mousemove", e => {
  mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
  mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
});

let t = 0;
function animate() {
  t += 0.016;
  const w = window.innerWidth, h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  if (Math.random() < 0.004 && shooting.length < 2) spawnShootingStar();

  stars.forEach(s => {
    s.y += s.vy * s.z;
    if (s.y < -10) s.y = h + 10;
    const px = s.x + mouseX * 14 * s.z;
    const py = s.y + mouseY * 14 * s.z;
    const tw = 0.45 + Math.sin(t * 2.2 + s.tw) * 0.55;
    ctx.beginPath();
    ctx.fillStyle = `rgba(127,220,255,${0.18 + tw * 0.62 * s.z})`;
    ctx.arc(px, py, s.r * s.z, 0, Math.PI * 2);
    ctx.fill();
  });

  for (let i = shooting.length - 1; i >= 0; i--) {
    const st = shooting[i];
    st.x += st.vx;
    st.y += st.vy;
    st.life -= 0.025;
    if (st.life <= 0) { shooting.splice(i, 1); continue; }
    const grad = ctx.createLinearGradient(st.x, st.y, st.x - st.vx * 8, st.y - st.vy * 8);
    grad.addColorStop(0, `rgba(234,249,255,${st.life})`);
    grad.addColorStop(1, "rgba(127,220,255,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(st.x, st.y);
    ctx.lineTo(st.x - st.vx * 8, st.y - st.vy * 8);
    ctx.stroke();
  }

  requestAnimationFrame(animate);
}
resize();
animate();

/* ---------- Blip ---------- */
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

/* ---------- Boot ---------- */
(async function boot() {
  ADMIN_USER_HASH = await sha256(ADMIN_USER);
  ADMIN_PASS_HASH = await sha256(ADMIN_PASS);
  applyBackground(DEFAULT_BG_URL);
  await migrateFromLocalStorage();
  await seedIfEmpty();
})();
