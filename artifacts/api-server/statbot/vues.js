// Transforme les chiffres du magasin en cartes. Sans dépendance à Discord :
// `ctx.noms` sait nommer un membre, un salon, etc.
const store = require("./store");
const r = require("./render");

const TOPS = {
  overview: ["Vue d'ensemble"],
  msgm: ["Top membres (messages)", "msgUsers", "user", "msg"],
  vocm: ["Top membres (vocal)", "vocUsers", "user", "voc"],
  msgc: ["Top salons (messages)", "msgSalons", "salon", "msg"],
  vocc: ["Top salons (vocal)", "vocSalons", "salon", "voc"],
  invm: ["Top inviteurs", "invites", "user", "inv"],
  inv: ["Top invitations", "codes", "code", "inv"],
  emoji: ["Top emojis", "emojis", "emoji", "emo"],
};

const format = { msg: (n) => r.nombre(n), voc: r.heures, inv: (n) => `${n} arrivée(s)`, emo: (n) => r.nombre(n) };

const liste = (entrees, type, fmt, noms) => entrees.slice(0, 10).map(([id, n]) => [noms[type](id), format[fmt](n)]);

/**
 * q = { guildId, type: "u"|"s"|"c"|"r"|"t", cible, jours, mode: "card"|"graph", top }
 * ctx = { noms, titre, avatar, badges, membres }
 */
async function dessiner(q, ctx) {
  const { guildId: g, jours, noms } = { ...q, noms: ctx.noms };
  const filtre = q.type === "u" ? { user: q.cible } : q.type === "c" ? { salon: q.cible } : q.type === "r" ? { users: ctx.membres } : {};
  const s = store.stats(g, jours, filtre);
  const entete = { titre: ctx.titre, avatar: ctx.avatar, jours };

  if (q.type === "t") {
    const [libelle, champ, type, fmt] = TOPS[q.top] || TOPS.overview;
    if (!champ) {
      return r.carteTop({
        ...entete, sousTitre: "Top statistiques",
        msgUsers: liste(s.msgUsers, "user", "msg", noms), msgSalons: liste(s.msgSalons, "salon", "msg", noms),
        vocUsers: liste(s.vocUsers, "user", "voc", noms), vocSalons: liste(s.vocSalons, "salon", "voc", noms),
      });
    }
    return r.carteClassement({ ...entete, sousTitre: libelle, lignes: liste(s[champ], type, fmt, noms) });
  }

  const serie = store.stats(g, Math.max(jours, 7), filtre).serie;
  const sousTitre = { u: "Statistiques du membre", s: "Statistiques du serveur", c: "Statistiques du salon", r: "Statistiques du rôle" }[q.type];
  if (q.mode === "graph") {
    return r.carteGraphe({
      ...entete, sousTitre, serie,
      badges: [{ label: "Messages", valeur: r.nombre(s.msg), point: "#57d68d" }, { label: "Heures vocales", valeur: r.heures(s.voc), point: "#f0649b" }],
    });
  }

  const periodes = [...new Set([1, Math.min(7, jours), jours])];
  const par = periodes.map((p) => [p, store.stats(g, p, filtre)]);
  const tout = store.stats(g, jours);
  const place = (l) => (l.findIndex(([id]) => id === q.cible) + 1 ? `#${l.findIndex(([id]) => id === q.cible) + 1}` : "Aucun");
  const premier = (ico, l, type, fmt) => (l[0] ? [ico, noms[type](l[0][0]), format[fmt](l[0][1])] : [ico, null]);

  const rangs = q.type === "u" ? [["Message", place(tout.msgUsers)], ["Vocal", place(tout.vocUsers)]]
    : q.type === "c" ? [["Message", place(tout.msgSalons)], ["Vocal", place(tout.vocSalons)]]
    : [["Actifs écrit", String(s.msgUsers.length)], ["Actifs voc", String(s.vocUsers.length)]];
  const salons = q.type !== "c";

  return r.carteResume({
    ...entete, sousTitre, serie, badges: ctx.badges,
    rangsTitre: q.type === "u" || q.type === "c" ? "Classement" : "Membres",
    rangs,
    messages: par.map(([p, x]) => [`${p}j`, `${r.nombre(x.msg)} messages`]),
    vocal: par.map(([p, x]) => [`${p}j`, r.heures(x.voc)]),
    topTitre: salons ? "Top salons" : "Top membres",
    top: salons
      ? [premier("salon", s.msgSalons, "salon", "msg"), premier("voc", s.vocSalons, "salon", "voc")]
      : [premier("salon", s.msgUsers, "user", "msg"), premier("voc", s.vocUsers, "user", "voc")],
    extra: { titre: "Emojis & invitations", lignes: [premier("emoji", s.emojis, "emoji", "emo"), ["invite", s.invites.length ? "Membres invités" : null, format.inv(s.invites.reduce((a, [, n]) => a + n, 0))]] },
  });
}

module.exports = { dessiner, TOPS };
