// node scripts/test-statbot.js [dossier]  — joue les commandes s? sur un faux
// serveur et enregistre les images produites.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "statbot-test-"));

const { Collection } = require("discord.js");
const store = require("../statbot/store");
const bot = require("../statbot");

const sortie = process.argv[2] || process.env.DATA_DIR;
const G = "g1";
const gens = ["alex", "nina", "sacha", "lou", "milo", "jade", "noa", "eli", "rio", "luna", "zoe"];
const ids = gens.map((_, i) => String(100000000000000000n + BigInt(i)));
const salons = [["200000000000000001", "chat"], ["200000000000000002", "cmd"], ["200000000000000003", "média"], ["300000000000000001", "salon 1"], ["300000000000000002", "chill"], ["300000000000000003", "gaming"]];

// Historique inventé sur 14 jours.
const vraiNow = Date.now;
let graine = 7;
const hasard = (n) => (graine = (graine * 48271) % 2147483647) % n;
for (let j = 13; j >= 0; j--) {
  Date.now = () => vraiNow() - j * 86_400_000;
  ids.forEach((u, i) => {
    for (let k = hasard(30 - i * 2) + 1; k > 0; k--) store.message(G, u, salons[hasard(5) % 3][0], gens[i]);
    store.vocal(G, u, salons[3 + hasard(3)][0], hasard(3000), gens[i]);
    store.emoji(G, u, Array(hasard(3)).fill(["😂", "🔥", "💀", "❤", ":nostalgie:"][hasard(5)]));
  });
  if (j % 3 === 0) store.invitation(G, ids[hasard(4)], ["abc123", "nostalgie"][hasard(2)], gens[hasard(4)]);
}
Date.now = vraiNow;

const users = new Collection(ids.map((id, i) => [id, { id, username: gens[i], createdAt: new Date("2024-02-22"), displayAvatarURL: () => null }]));
const membres = new Collection(ids.map((id) => [id, { id, user: users.get(id), joinedAt: new Date("2026-03-12") }]));
membres.fetch = async (id) => membres.get(id);
users.fetch = async (id) => users.get(id);
const channels = new Collection(salons.map(([id, name]) => [id, { id, name, type: 0, permissionsFor: () => ({ has: () => true }) }]));
const client = { users, ws: { ping: 42 } };
const guild = {
  id: G, name: "nostalgie", client, createdAt: new Date("2025-01-05"), memberCount: 214, iconURL: () => null,
  members: { cache: membres, fetch: membres.fetch }, channels: { cache: channels },
  roles: { cache: new Collection([["400000000000000001", { id: "400000000000000001", name: "Actifs", members: new Collection(ids.slice(0, 4).map((i) => [i, 1])) }]]) },
};

let dernier;
const garder = (nom) => {
  const png = dernier.files[0].attachment;
  assert(png.length > 5000, `${nom} : image vide`);
  fs.writeFileSync(path.join(sortie, `${nom}.png`), png);
  console.log("ok", nom);
};
const taper = async (contenu) => {
  dernier = null;
  await bot.commande({
    content: contenu, guild, client, author: { id: ids[0] }, member: {}, channel: { ...channels.first(), sendTyping: async () => {} },
    reply: async (x) => (dernier = x),
  });
  return dernier;
};
const cliquer = async (rang, index, values) => {
  const id = dernier.components[rang].components[index].data.custom_id;
  await bot.clic({
    customId: id, values, user: { id: ids[0] }, guild,
    update: async (x) => (dernier = { ...dernier, ...x }), deferUpdate: async () => {}, editReply: async (x) => (dernier = x),
  });
};

(async () => {
  fs.mkdirSync(sortie, { recursive: true });
  await taper("s?u"); garder("1-membre");
  await cliquer(0, 0); garder("2-graphique");
  await taper("s?t"); garder("3-top");
  await cliquer(0, 0, ["msgm"]); garder("4-top-messages");
  await cliquer(0, 0, ["vocc"]); garder("5-top-vocal-salons");
  await cliquer(1, 0); // horloge
  assert.equal(dernier.components[0].components.length, 5);
  await cliquer(0, 4); assert(dernier.components[0].components[0].data.custom_id.includes(":30:"));
  await taper("s?s"); garder("6-serveur");
  await taper("s?c #chat"); garder("7-salon");
  await taper("s?r @actifs 30"); garder("8-role");
  await taper("s?e"); garder("9-emojis");
  await taper("s?i"); garder("10-inviteurs");
  assert((await taper("s?help")).includes("s?t"));
  assert((await taper("s?u inconnu")).includes("introuvable"));
  assert.equal(await taper("s?nimporte"), null);
  assert.deepEqual(bot.emojisDe("yo <:nos:123456> 🔥 ©"), [":nos:", "🔥"]);
  await taper("s?privacy");
  assert.equal(store.stats(G, 14, { user: ids[0] }).msg, 0);
  console.log("Tout est bon.");
})().catch((e) => { console.error(e); process.exit(1); });
