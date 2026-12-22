const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");

for (const g of ["Regular", "SemiBold", "Bold"]) {
  GlobalFonts.registerFromPath(path.join(__dirname, "..", "statbot", "fonts", `Inter-${g}.otf`), `SB ${g}`);
}

const L = 900;

function toile(h, couleur) {
  const canvas = createCanvas(L * 2, h * 2);
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.beginPath();
  ctx.roundRect(0, 0, L, h, 28);
  ctx.clip();
  const fond = ctx.createLinearGradient(0, 0, L, h);
  fond.addColorStop(0, "#232544");
  fond.addColorStop(1, "#121319");
  ctx.fillStyle = fond;
  ctx.fillRect(0, 0, L, h);
  const halo = ctx.createRadialGradient(L, 0, 0, L, 0, 520);
  halo.addColorStop(0, couleur + "66");
  halo.addColorStop(1, couleur + "00");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, L, h);
  return { canvas, ctx };
}

function texte(ctx, t, x, y, taille, couleur = "#fff", align = "left", max = L - 80, graisse = "Bold") {
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = couleur;
  do ctx.font = `${taille}px "SB ${graisse}", sans-serif`;
  while (ctx.measureText(t).width > max && --taille > 12);
  ctx.fillText(t, x, y);
  return ctx.measureText(t).width;
}

function boite(ctx, x, y, l, h, r, couleur) {
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, r);
  ctx.fillStyle = couleur;
  ctx.fill();
}

async function carteQuestion({ jeu, niveau, question, gros, drapeau }) {
  const { canvas, ctx } = toile(500, niveau.couleur);
  texte(ctx, jeu.toUpperCase(), 36, 46, 24);
  const badge = `${niveau.nom} • +${niveau.points} pt${niveau.points > 1 ? "s" : ""}`;
  ctx.font = '20px "SB Bold"';
  const l = ctx.measureText(badge).width + 36;
  boite(ctx, L - 36 - l, 26, l, 40, 20, niveau.couleur);
  texte(ctx, badge, L - 36 - l / 2, 47, 20, "#14151a", "center");

  if (drapeau) {
    const img = await loadImage(path.join(__dirname, "drapeaux", `${drapeau}.svg`));
    ctx.save();
    ctx.shadowColor = "#000a";
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    boite(ctx, 250, 96, 400, 300, 18, "#fff");
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(250, 96, 400, 300, 18);
    ctx.clip();
    ctx.drawImage(img, 250, 96, 400, 300);
    ctx.restore();
    texte(ctx, question, L / 2, 446, 32, "#fff", "center");
  } else {
    boite(ctx, 36, 100, L - 72, 280, 24, "#ffffff12");
    texte(ctx, gros || question, L / 2, 242, gros ? 96 : question.length < 22 ? 80 : 40, "#fff", "center", L - 130);
    if (gros) texte(ctx, question, L / 2, 440, 28, "#b9bbd0", "center", L - 80, "SemiBold");
    else texte(ctx, "Clique sur la bonne réponse", L / 2, 440, 24, "#b9bbd0", "center", L - 80, "SemiBold");
  }
  return canvas.toBuffer("image/png");
}

/** lignes : [[nom, points, victoires]] */
async function carteTop({ titre, lignes }) {
  const { canvas, ctx } = toile(620, "#f5c451");
  texte(ctx, "CLASSEMENT", L / 2, 46, 34, "#fff", "center");
  texte(ctx, titre, L / 2, 82, 18, "#b9bbd0", "center", L - 80, "SemiBold");
  if (!lignes.length) texte(ctx, "Personne n'a encore marqué.", L / 2, 320, 26, "#b9bbd0", "center");
  const medailles = ["#f5c451", "#c9ced8", "#d08b5b"];
  [[1, 120, 190], [0, 340, 230], [2, 560, 160]].forEach(([i, x, h]) => {
    if (!lignes[i]) return;
    const [nom, pts] = lignes[i];
    const y = 340 - h;
    boite(ctx, x, y + 50, 220, h - 40, 18, medailles[i] + "30");
    boite(ctx, x + 80, y + 20, 60, 60, 30, medailles[i]);
    texte(ctx, String(i + 1), x + 110, y + 51, 28, "#14151a", "center");
    texte(ctx, nom, x + 110, y + 108, 24, "#fff", "center", 200);
    texte(ctx, `${pts} pts`, x + 110, y + 140, 22, medailles[i], "center");
  });
  lignes.slice(3, 8).forEach(([nom, pts], k) => {
    const y = 378 + k * 46;
    boite(ctx, 120, y, 660, 38, 10, "#ffffff12");
    texte(ctx, `${k + 4}`, 146, y + 20, 18, "#b9bbd0", "center");
    texte(ctx, nom, 180, y + 20, 20, "#fff", "left", 440);
    texte(ctx, `${pts} pts`, 760, y + 20, 20, "#fff", "right");
  });
  return canvas.toBuffer("image/png");
}

module.exports = { carteQuestion, carteTop };
