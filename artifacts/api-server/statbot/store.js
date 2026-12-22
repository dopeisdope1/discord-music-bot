// Statistiques par jour et par serveur. Écrites sur disque une fois par minute.
const path = require("path");
const { ecrireJson, lireJson } = require("../utils/jsonFile");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const FICHIER = path.join(DATA_DIR, "statbot.json");
const JOURS_GARDES = 31;

let cache = null;
let modifie = false;

function data() {
  if (cache) return cache;
  try {
    cache = lireJson(FICHIER);
  } catch {
    cache = { guilds: {}, optout: {} };
  }
  return cache;
}

function flush() {
  if (!modifie) return;
  try {
    ecrireJson(FICHIER, cache);
    modifie = false;
  } catch (err) {
    console.error("[statbot] sauvegarde impossible :", err.message);
  }
}

const jour = (decalage = 0) => new Date(Date.now() - decalage * 86_400_000).toISOString().slice(0, 10);
const guilde = (g) => (data().guilds[g] ??= { days: {}, names: {} });

function entree(g) {
  const d = guilde(g).days;
  const cle = jour();
  if (!d[cle]) {
    d[cle] = { m: {}, v: {}, e: {}, i: {}, c: {} };
    for (const vieux of Object.keys(d).sort().slice(0, -JOURS_GARDES)) delete d[vieux];
  }
  modifie = true;
  return d[cle];
}

const ajouter = (obj, cle, n) => (obj[cle] = (obj[cle] || 0) + n);
const exclu = (u) => Boolean(data().optout[u]);

function message(g, u, salon, nom) {
  if (exclu(u)) return;
  ajouter((entree(g).m[u] ??= {}), salon, 1);
  guilde(g).names[u] = nom;
}

function vocal(g, u, salon, secondes, nom) {
  if (exclu(u) || secondes <= 0) return;
  ajouter((entree(g).v[u] ??= {}), salon, secondes);
  guilde(g).names[u] = nom;
}

function emoji(g, u, liste) {
  if (exclu(u)) return;
  for (const e of liste) ajouter((entree(g).e[u] ??= {}), e, 1);
}

function invitation(g, inviteur, code, nom) {
  const e = entree(g);
  ajouter(e.c, code, 1);
  if (inviteur && !exclu(inviteur)) {
    ajouter(e.i, inviteur, 1);
    guilde(g).names[inviteur] = nom;
  }
}

/** Active/désactive le suivi d'un membre ; la désactivation efface ses données. */
function basculerPrivacy(u) {
  const d = data();
  if (d.optout[u]) delete d.optout[u];
  else {
    d.optout[u] = true;
    for (const g of Object.values(d.guilds)) {
      delete g.names[u];
      for (const j of Object.values(g.days)) for (const k of ["m", "v", "e", "i"]) delete j[k][u];
    }
  }
  modifie = true;
  flush();
  return Boolean(d.optout[u]);
}

const trier = (totaux) => Object.entries(totaux).sort((a, b) => b[1] - a[1]);

/**
 * Totaux sur les `jours` derniers jours.
 * filtre : { user } | { salon } | { users: Set } — absent = tout le serveur.
 */
function stats(g, jours, filtre = {}) {
  const res = { msgUsers: {}, msgSalons: {}, vocUsers: {}, vocSalons: {}, emojis: {}, invites: {}, codes: {}, serie: [], msg: 0, voc: 0 };
  const garde = (u) => (!filtre.user || u === filtre.user) && (!filtre.users || filtre.users.has(u));
  for (let i = jours - 1; i >= 0; i--) {
    const cle = jour(i);
    const e = guilde(g).days[cle];
    const point = { date: cle, msg: 0, voc: 0 };
    res.serie.push(point);
    if (!e) continue;
    for (const [champ, users, salons, total] of [["m", "msgUsers", "msgSalons", "msg"], ["v", "vocUsers", "vocSalons", "voc"]]) {
      for (const [u, parSalon] of Object.entries(e[champ])) {
        if (!garde(u)) continue;
        for (const [s, n] of Object.entries(parSalon)) {
          if (filtre.salon && s !== filtre.salon) continue;
          ajouter(res[users], u, n);
          ajouter(res[salons], s, n);
          point[total] += n;
          res[total] += n;
        }
      }
    }
    for (const [u, liste] of Object.entries(e.e)) {
      if (garde(u)) for (const [k, n] of Object.entries(liste)) ajouter(res.emojis, k, n);
    }
    for (const [u, n] of Object.entries(e.i)) if (garde(u)) ajouter(res.invites, u, n);
    for (const [c, n] of Object.entries(e.c)) ajouter(res.codes, c, n);
  }
  for (const k of ["msgUsers", "msgSalons", "vocUsers", "vocSalons", "emojis", "invites", "codes"]) res[k] = trier(res[k]);
  return res;
}

const nom = (g, u) => guilde(g).names[u];

module.exports = { message, vocal, emoji, invitation, basculerPrivacy, stats, nom, flush };
