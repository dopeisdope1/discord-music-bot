// Dessin des cartes (PNG) façon tableau de bord sombre.
const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");

for (const g of ["Regular", "SemiBold", "Bold"]) {
  GlobalFonts.registerFromPath(path.join(__dirname, "fonts", `Inter-${g}.otf`), `SB ${g}`);
}

const L = 940;
const ECHELLE = 2;
const C = {
  panneau: "#ffffff0f", ligne: "#0d0e1466", pastille: "#0b0c11aa",
  texte: "#f2f3f5", gris: "#9a9da6", msg: "#57d68d", voc: "#f0649b", grille: "#34363d",
};

function police(ctx, taille, graisse = "Regular") {
  ctx.font = `${taille}px "SB ${graisse}", "Noto Color Emoji", "DejaVu Sans", sans-serif`;
}

function texte(ctx, t, x, y, { taille = 18, graisse = "Regular", couleur = C.texte, align = "left", max } = {}) {
  police(ctx, taille, graisse);
  ctx.fillStyle = couleur;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  let s = String(t);
  if (max && ctx.measureText(s).width > max) {
    const car = Array.from(s);
    while (car.length && ctx.measureText(car.join("") + "…").width > max) car.pop();
    s = car.join("") + "…";
  }
  ctx.fillText(s, x, y);
  return ctx.measureText(s).width;
}

function boite(ctx, x, y, l, h, r, couleur) {
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, r);
  ctx.fillStyle = couleur;
  ctx.fill();
}

// Icônes dessinées à la main (aucune police d'icônes nécessaire).
function icone(ctx, type, x, y, couleur = C.gris) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ctx.fillStyle = couleur;
  ctx.lineWidth = 2.4;
  ctx.lineCap = ctx.lineJoin = "round";
  const trait = (...p) => {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.stroke();
  };
  const rond = (cx, cy, r, a = 0, b = Math.PI * 2) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, a, b);
    ctx.stroke();
  };
  if (type === "salon") { trait(-3, -9, -6, 9); trait(6, -9, 3, 9); trait(-8, -3, 9, -3); trait(-9, 4, 8, 4); }
  if (type === "voc") {
    ctx.beginPath(); ctx.moveTo(-9, -4); ctx.lineTo(-4, -4); ctx.lineTo(2, -9); ctx.lineTo(2, 9); ctx.lineTo(-4, 4); ctx.lineTo(-9, 4); ctx.fill();
    rond(2, 0, 5, -0.9, 0.9); rond(2, 0, 9.5, -0.9, 0.9);
  }
  if (type === "trophee") { trait(-6, -8, 6, -8, 5, -1, 0, 3, -5, -1, -6, -8); trait(0, 3, 0, 8); trait(-5, 8, 5, 8); rond(-6, -5, 3, 1.6, 4.7); rond(6, -5, 3, -1.6, 1.6); }
  if (type === "courbe") { trait(-9, -8, -9, 8, 9, 8); trait(-5, 3, -1, -2, 3, 1, 8, -6); }
  if (type === "emoji") { rond(0, 0, 9); rond(0, 1, 4.5, 0.3, 2.8); rond(-3.2, -3, 0.6); rond(3.2, -3, 0.6); }
  if (type === "invite") { rond(-3, -4, 4); rond(-3, 9, 7.5, 3.4, 6.0); trait(6, -3, 6, 5); trait(2, 1, 10, 1); }
  ctx.restore();
}

async function image(url) {
  if (!url) return null;
  try {
    return await loadImage(typeof url === "string" ? Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(5000) })).arrayBuffer()) : url);
  } catch {
    return null;
  }
}

async function base(hauteur, { titre, sousTitre, avatar, badges = [], jours }) {
  const canvas = createCanvas(L * ECHELLE, hauteur * ECHELLE);
  const ctx = canvas.getContext("2d");
  ctx.scale(ECHELLE, ECHELLE);
  const fond = ctx.createLinearGradient(0, 0, L, hauteur);
  fond.addColorStop(0, "#23253f");
  fond.addColorStop(1, "#121319");
  boite(ctx, 0, 0, L, hauteur, 26, fond);
  for (const [x, y, couleur] of [[L, 0, "#5865f2"], [0, hauteur, "#f0649b"]]) {
    const halo = ctx.createRadialGradient(x, y, 0, x, y, 460);
    halo.addColorStop(0, couleur + "40");
    halo.addColorStop(1, couleur + "00");
    boite(ctx, 0, 0, L, hauteur, 26, halo);
  }

  const img = await image(avatar);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(20, 20, 72, 72, 18);
  ctx.clip();
  if (img) ctx.drawImage(img, 20, 20, 72, 72);
  else {
    const d = ctx.createLinearGradient(20, 20, 92, 92);
    d.addColorStop(0, "#5865f2");
    d.addColorStop(1, "#f0649b");
    ctx.fillStyle = d;
    ctx.fillRect(20, 20, 72, 72);
    texte(ctx, Array.from(titre)[0]?.toUpperCase() || "?", 56, 58, { taille: 34, graisse: "Bold", align: "center" });
  }
  ctx.restore();

  let droite = L - 20;
  for (const b of [...badges].reverse()) {
    police(ctx, 20, "Bold");
    const l = Math.max(150, ctx.measureText(b.valeur).width + 36);
    droite -= l;
    boite(ctx, droite, 22, l, 68, 14, C.panneau);
    texte(ctx, b.label, droite + 16, 41, { taille: 14, couleur: C.gris });
    if (b.point) boite(ctx, droite + l - 26, 35, 12, 12, 6, b.point);
    texte(ctx, b.valeur, droite + 16, 68, { taille: 20, graisse: "Bold" });
    droite -= 12;
  }
  texte(ctx, titre, 108, 44, { taille: 30, graisse: "Bold", max: droite - 116 });
  texte(ctx, sousTitre, 108, 76, { taille: 18, couleur: C.gris, max: droite - 116 });

  texte(ctx, `Période : ${jours} derniers jours  •  Fuseau : UTC`, 24, hauteur - 24, { taille: 14, couleur: C.gris });
  texte(ctx, "Stats", L - 24, hauteur - 24, { taille: 14, graisse: "SemiBold", couleur: C.gris, align: "right" });
  return { canvas, ctx };
}

function panneau(ctx, x, y, l, h, titre, ico) {
  boite(ctx, x, y, l, h, 16, C.panneau);
  ctx.strokeStyle = "#ffffff14";
  ctx.lineWidth = 1;
  ctx.stroke();
  texte(ctx, titre, x + 16, y + 26, { taille: 19, graisse: "Bold" });
  if (ico) icone(ctx, ico, x + l - 26, y + 26, { voc: C.voc, salon: C.msg, trophee: "#f5c451" }[ico] || "#8b93ff");
}

/** Ligne « pastille | valeur ». */
function ligne(ctx, x, y, l, gauche, droite, lg = 62) {
  boite(ctx, x, y, l, 38, 9, C.ligne);
  boite(ctx, x, y, lg, 38, 9, C.pastille);
  texte(ctx, gauche, x + lg / 2, y + 20, { graisse: "Bold", taille: 16, align: "center", max: lg - 10 });
  texte(ctx, droite, x + lg + 12, y + 20, { taille: 17, max: l - lg - 20 });
}

/** Ligne de classement « rang | nom ..... score ». */
function rang(ctx, x, y, l, n, nom, score, part = 0, teinte = C.msg) {
  boite(ctx, x, y, l, 40, 9, C.ligne);
  boite(ctx, x, y, 44, 40, 9, C.pastille);
  const medaille = ["#f5c451", "#c9ced8", "#d08b5b"][n - 1] || C.gris;
  texte(ctx, n, x + 22, y + 21, { graisse: "Bold", taille: 17, couleur: medaille, align: "center" });
  if (nom == null) return;
  if (part > 0) boite(ctx, x + 48, y + 4, Math.max(8, (l - 52) * part), 32, 7, teinte + "2e");
  police(ctx, 16, "Bold");
  const ls = ctx.measureText(score).width + 24;
  boite(ctx, x + l - ls - 6, y + 6, ls, 28, 7, C.pastille);
  texte(ctx, score, x + l - ls / 2 - 6, y + 21, { graisse: "Bold", taille: 16, align: "center" });
  texte(ctx, nom, x + 56, y + 21, { taille: 17, max: l - ls - 74 });
}

const nombre = (n) => Math.round(n).toLocaleString("en-US").replace(/,/g, " ");
// Longueur de barre : score rapporté au premier du classement.
const part = (liste, i) => (liste[i] ? parseFloat(liste[i][1].replace(/\s/g, "")) / (parseFloat(liste[0][1].replace(/\s/g, "")) || 1) : 0);
const heures = (s) => `${+(s / 3600).toFixed(2)} h`;

function graphe(ctx, x, y, l, h, serie, axes = true) {
  const maxM = Math.max(4, ...serie.map((p) => p.msg));
  const maxV = Math.max(1, ...serie.map((p) => p.voc / 3600));
  const px = (i) => x + (serie.length > 1 ? (i * l) / (serie.length - 1) : l / 2);
  if (axes) {
    for (let k = 0; k <= 4; k++) {
      const gy = y + h - (k * h) / 4;
      ctx.fillStyle = C.grille;
      ctx.fillRect(x, gy, l, 1);
      texte(ctx, +((maxM * k) / 4).toFixed(1), x - 10, gy, { taille: 13, couleur: C.msg, align: "right" });
      texte(ctx, +((maxV * k) / 4).toFixed(1), x + l + 10, gy, { taille: 13, couleur: C.voc });
    }
    const pas = Math.ceil(serie.length / 10);
    serie.forEach((p, i) => {
      if ((serie.length - 1 - i) % pas) return;
      texte(ctx, `${p.date.slice(8)}/${p.date.slice(5, 7)}`, px(i), y + h + 20, { taille: 13, couleur: C.gris, align: "center" });
    });
  }
  for (const [champ, max, div, couleur] of [["voc", maxV, 3600, C.voc], ["msg", maxM, 1, C.msg]]) {
    const pts = serie.map((p, i) => [px(i), y + h - (p[champ] / div / max) * h]);
    const tracer = () => {
      ctx.beginPath();
      ctx.moveTo(...pts[0]);
      for (let i = 1; i < pts.length; i++) {
        const m = (pts[i - 1][0] + pts[i][0]) / 2;
        ctx.bezierCurveTo(m, pts[i - 1][1], m, pts[i][1], ...pts[i]);
      }
    };
    tracer();
    ctx.lineTo(px(serie.length - 1), y + h);
    ctx.lineTo(px(0), y + h);
    const d = ctx.createLinearGradient(0, y, 0, y + h);
    d.addColorStop(0, couleur + "55");
    d.addColorStop(1, couleur + "00");
    ctx.fillStyle = d;
    ctx.fill();
    tracer();
    ctx.strokeStyle = couleur;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }
}

function legende(ctx, x, y) {
  for (const [nom, couleur, dx] of [["Messages", C.msg, -170], ["Vocal", C.voc, -60]]) {
    boite(ctx, x + dx, y - 6, 12, 12, 6, couleur);
    texte(ctx, nom, x + dx + 18, y, { taille: 15, graisse: "SemiBold" });
  }
}

/**
 * Carte « vue d'ensemble » (membre, serveur, salon, rôle).
 * d = { titre, sousTitre, avatar, badges, jours, rangs:[[label,val]], messages:[[1d..]], vocal:[...],
 *       top:[[icone,nom,valeur]], extra:{titre, lignes:[[icone,nom,valeur]]}, serie }
 */
async function carteResume(d) {
  const { canvas, ctx } = await base(668, d);
  const l = 292;
  panneau(ctx, 20, 110, l, 176, d.rangsTitre || "Classement", "trophee");
  d.rangs.forEach(([k, v], i) => ligne(ctx, 32, 156 + i * 46, l - 24, k, v, 120));
  [["Messages", "salon", d.messages, 324], ["Vocal", "voc", d.vocal, 628]].forEach(([t, ic, vals, x]) => {
    panneau(ctx, x, 110, l, 176, t, ic);
    vals.forEach(([k, v], i) => ligne(ctx, x + 12, 152 + i * 43, l - 24, k, v));
  });
  [[d.topTitre || "Top salons", "courbe", d.top, 20], [d.extra.titre, "emoji", d.extra.lignes, 476]].forEach(([t, ic, lignes, x]) => {
    panneau(ctx, x, 298, 444, 142, t, ic);
    lignes.forEach(([i, nom, val], k) => {
      const y = 338 + k * 48;
      icone(ctx, i, x + 30, y + 20);
      boite(ctx, x + 56, y, 376, 40, 9, C.ligne);
      texte(ctx, nom ?? "Aucune donnée", x + 70, y + 21, { graisse: "SemiBold", couleur: nom ? C.texte : C.gris, max: 240 });
      if (nom) texte(ctx, val, x + 418, y + 21, { taille: 16, couleur: C.gris, align: "right" });
    });
  });
  panneau(ctx, 20, 452, 900, 168, "Activité");
  legende(ctx, 904, 478);
  graphe(ctx, 36, 502, 868, 102, d.serie, false);
  return canvas.toBuffer("image/png");
}

/** Grand graphique. */
async function carteGraphe(d) {
  const { canvas, ctx } = await base(560, d);
  panneau(ctx, 20, 110, 900, 400, "Évolution", null);
  legende(ctx, 904, 136);
  graphe(ctx, 76, 170, 788, 290, d.serie);
  return canvas.toBuffer("image/png");
}

/** Vue d'ensemble des tops : 4 colonnes de 3. */
async function carteTop(d) {
  const { canvas, ctx } = await base(520, d);
  [["Messages", "salon", d.msgUsers, d.msgSalons, 112], ["Vocal", "voc", d.vocUsers, d.vocSalons, 298]].forEach(([t, ic, g, dr, y]) => {
    icone(ctx, ic, 32, y + 14, C.texte);
    texte(ctx, t, 50, y + 15, { taille: 21, graisse: "Bold" });
    for (const [liste, x] of [[g, 20], [dr, 476]]) {
      for (let i = 0; i < 3; i++) rang(ctx, x, y + 38 + i * 46, 444, i + 1, liste[i]?.[0], liste[i]?.[1], part(liste, i), ic === "voc" ? C.voc : C.msg);
    }
  });
  return canvas.toBuffer("image/png");
}

/** Un classement complet (10 lignes). */
async function carteClassement(d) {
  const { canvas, ctx } = await base(630, d);
  if (!d.lignes.length) texte(ctx, "Aucune donnée pour l'instant.", L / 2, 320, { couleur: C.gris, align: "center", taille: 22 });
  d.lignes.slice(0, 10).forEach(([nom, score], i) => rang(ctx, 20, 112 + i * 47, 900, i + 1, nom, score, part(d.lignes, i), "#8b93ff"));
  return canvas.toBuffer("image/png");
}

module.exports = { carteResume, carteGraphe, carteTop, carteClassement, nombre, heures };
