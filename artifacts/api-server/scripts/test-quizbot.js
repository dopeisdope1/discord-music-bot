// node scripts/test-quizbot.js [dossier] — joue des manches sur un faux salon.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "quizbot-test-"));
process.env.QUIZ_MEMOIRE_MS = "10";

const bot = require("../quizbot");
const { JEUX, NIVEAUX } = require("../quizbot/jeux");
const render = require("../quizbot/render");
const { PAYS } = require("../quizbot/data");
const sortie = process.argv[2] || process.env.DATA_DIR;
const garder = (nom, png) => fs.writeFileSync(path.join(sortie, `${nom}.png`), png);
const guild = { id: "g", name: "Mon serveur" };
let envoye;
const channel = { send: async (c) => (envoye = { ...c, edit: async (x) => Object.assign(envoye, x) }) };
const user = { id: "1", username: "alex" };

(async () => {
  fs.mkdirSync(sortie, { recursive: true });
  for (const [k, jeu] of Object.entries(JEUX)) {
    for (const niveau of Object.keys(NIVEAUX)) {
      for (let n = 0; n < 200; n++) {
        const m = jeu.creer(niveau);
        if (m.choix) assert(new Set(m.choix).size === 4 && m.choix.includes(m.reponse), `${k} ${niveau} : ${m.choix}`);
      }
    }
    await bot.message({ content: `q?${k} moyen`, channelId: "c", channel, guild, author: user, reply: async () => {} });
    const m = bot.manches.get("c");
    garder(`jeu-${k}`, envoye.files[0].attachment);
    if (m.choix) {
      await bot.clic({ customId: `qz:rep:${m.id}:${m.choix.indexOf(m.reponse)}`, channelId: "c", user, guild, deferUpdate: async () => {} });
    } else {
      await bot.message({ content: m.reponse.toUpperCase(), channelId: "c", guild, author: user });
    }
    assert(envoye.content.startsWith("✅"), k);
    assert(!bot.manches.has("c"));
    console.log("ok", k);
  }
  // Tous les drapeaux se chargent.
  for (const [drapeau] of Object.values(PAYS).flat()) await render.carteQuestion({ jeu: "x", niveau: NIVEAUX.facile, question: "?", drapeau });
  garder("top", await render.carteTop({ titre: guild.name, lignes: ["alex", "nina", "lou", "milo", "jade", "noa"].map((n, i) => [n, 90 - i * 12]) }));
  console.log("Tout est bon.");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
