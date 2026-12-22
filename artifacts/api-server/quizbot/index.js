// Bot de jeux/quiz (préfixe q?), avec son propre token (QUIZBOT_TOKEN).
const path = require("path");
const {
  Client, GatewayIntentBits, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, AttachmentBuilder, Events,
} = require("discord.js");
const { ecrireJson, lireJson } = require("../utils/jsonFile");
const { JEUX, NIVEAUX } = require("./jeux");
const render = require("./render");

const PREFIXE = process.env.QUIZBOT_PREFIX || "q?";
const FICHIER = path.join(process.env.DATA_DIR || path.join(__dirname, "..", "data"), "quizbot.json");
const manches = new Map(); // salon -> manche en cours
let scores = null;
let compteur = 0;

function lesScores() {
  if (scores) return scores;
  try {
    scores = lireJson(FICHIER);
  } catch {
    scores = {};
  }
  return scores;
}

function marquer(guildId, user, points) {
  const s = ((lesScores()[guildId] ??= {})[user.id] ??= { points: 0, victoires: 0 });
  s.nom = user.username;
  s.points += points;
  s.victoires += 1;
  ecrireJson(FICHIER, scores);
  return s;
}

const rangee = (...c) => new ActionRowBuilder().addComponents(...c);
const bouton = (id, label, style = ButtonStyle.Secondary, emoji) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label.slice(0, 80)).setStyle(style);
  if (emoji) b.setEmoji(emoji);
  return b;
};

function menu() {
  return {
    content: "🎮 **Choisis un jeu**",
    components: [rangee(new StringSelectMenuBuilder().setCustomId("qz:jeu").setPlaceholder("Jeu…")
      .addOptions(Object.entries(JEUX).map(([value, j]) => ({ value, label: j.nom, emoji: j.emoji }))))],
  };
}

function choixNiveau(jeu) {
  const styles = { facile: ButtonStyle.Success, moyen: ButtonStyle.Primary, difficile: ButtonStyle.Danger };
  return {
    content: `${JEUX[jeu].emoji} **${JEUX[jeu].nom}** — quel niveau ?`,
    components: [rangee(...Object.entries(NIVEAUX).map(([k, n]) => bouton(`qz:go:${jeu}:${k}`, n.nom, styles[k])))],
  };
}

const image = (png) => [new AttachmentBuilder(png, { name: "quiz.png" })];
const boutonsChoix = (m, fini) => (m.choix ? [rangee(...m.choix.map((c, i) => bouton(
  `qz:rep:${m.id}:${i}`, c,
  fini && c === m.reponse ? ButtonStyle.Success : ButtonStyle.Secondary,
).setDisabled(Boolean(fini))))] : []);
const suite = (m) => rangee(
  bouton(`qz:go:${m.jeu}:${m.niveau}`, "Suivant", ButtonStyle.Primary, "▶️"),
  bouton("qz:menu", "Autre jeu", ButtonStyle.Secondary, "🎮"),
  bouton("qz:top", "Classement", ButtonStyle.Secondary, "🏆"),
);

/** Lance une manche ; `envoyer` publie le message et le renvoie. */
async function lancer(salonId, jeu, niveau, envoyer) {
  if (manches.has(salonId)) return false;
  const m = { id: String(++compteur), jeu, niveau, essais: new Set(), ...JEUX[jeu].creer(niveau) };
  manches.set(salonId, m);
  const carte = (question, gros) => render.carteQuestion({ jeu: JEUX[jeu].nom, niveau: NIVEAUX[niveau], question, gros, drapeau: m.drapeau });
  try {
    m.message = await envoyer({ files: image(await carte(m.texte, m.gros)), components: m.cache ? [] : boutonsChoix(m) });
    if (m.cache) {
      await new Promise((r) => setTimeout(r, Number(process.env.QUIZ_MEMOIRE_MS ?? 4000)));
      await m.message.edit({ files: image(await carte(m.cache, "?")), attachments: [], components: boutonsChoix(m) });
    }
  } catch (err) {
    manches.delete(salonId);
    throw err;
  }
  m.minuteur = setTimeout(() => finir(salonId, m).catch((e) => console.error("[quizbot]", e.message)), (m.secondes || 20) * 1000);
  return true;
}

async function finir(salonId, m, gagnant, guildId) {
  if (manches.get(salonId) !== m) return;
  manches.delete(salonId);
  clearTimeout(m.minuteur);
  let annonce = `⏰ Temps écoulé ! C'était **${m.reponse}**.`;
  if (gagnant) {
    const s = marquer(guildId, gagnant, NIVEAUX[m.niveau].points);
    annonce = `✅ **${gagnant.username}** trouve **${m.reponse}** (+${NIVEAUX[m.niveau].points}) — total ${s.points} pts`;
  }
  await m.message.edit({ content: annonce, components: [...boutonsChoix(m, true), suite(m)] });
}

async function classement(guild) {
  const lignes = Object.values(lesScores()[guild.id] || {}).sort((a, b) => b.points - a.points).map((s) => [s.nom, s.points, s.victoires]);
  return { files: image(await render.carteTop({ titre: guild.name, lignes })) };
}

const AIDE = [
  `🎮 **Jeux** : \`${PREFIXE}jeu\``,
  ...Object.entries(JEUX).map(([k, j]) => `${j.emoji} \`${PREFIXE}${k} [facile|moyen|difficile]\``),
  `🏆 \`${PREFIXE}top\`  •  \`${PREFIXE}stats\``,
].join("\n");

const sansAccent = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

async function message(msg) {
  const m = manches.get(msg.channelId);
  if (m && !m.choix && sansAccent(msg.content) === sansAccent(m.reponse)) return finir(msg.channelId, m, msg.author, msg.guild.id);
  if (!msg.content.toLowerCase().startsWith(PREFIXE)) return;
  const [nom, niveau] = sansAccent(msg.content.slice(PREFIXE.length)).split(/\s+/);
  if (nom === "help" || !nom) return msg.reply(AIDE);
  if (nom === "jeu" || nom === "jeux") return msg.reply(menu());
  if (nom === "top") return msg.reply(await classement(msg.guild));
  if (nom === "stats") {
    const s = lesScores()[msg.guild.id]?.[msg.author.id];
    return msg.reply(s ? `📊 **${s.points}** pts • **${s.victoires}** bonnes réponses` : "Tu n'as pas encore joué.");
  }
  if (!Object.hasOwn(JEUX, nom)) return;
  if (!Object.hasOwn(NIVEAUX, niveau || "")) return msg.reply(choixNiveau(nom));
  if (!(await lancer(msg.channelId, nom, niveau, (c) => msg.channel.send(c)))) return msg.reply("Une manche est déjà en cours ici.");
}

async function clic(i) {
  if (!i.customId?.startsWith("qz:")) return;
  const [, action, a, b] = i.customId.split(":");
  const prive = (content) => i.reply({ content, flags: 64 });
  if (action === "menu") return i.reply({ ...menu(), flags: 64 });
  if (action === "jeu") return i.update(choixNiveau(i.values[0]));
  if (action === "top") {
    await i.deferReply({ flags: 64 });
    return i.editReply(await classement(i.guild));
  }
  if (action === "go") {
    if (manches.has(i.channelId)) return prive("Une manche est déjà en cours ici.");
    await i.deferUpdate();
    return lancer(i.channelId, a, b, (c) => i.channel.send(c));
  }
  const m = manches.get(i.channelId);
  if (!m || m.id !== a) return prive("Cette manche est finie.");
  if (m.essais.has(i.user.id)) return prive("Une seule réponse par manche 😉");
  m.essais.add(i.user.id);
  if (m.choix[Number(b)] !== m.reponse) return prive("❌ Raté !");
  await i.deferUpdate();
  return finir(i.channelId, m, i.user, i.guild.id);
}

function start(token) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    allowedMentions: { parse: [], repliedUser: false },
  });
  const erreur = (e) => console.error("[quizbot]", e?.stack || e);
  client.once(Events.ClientReady, () => console.log(`[quizbot] connecté : ${client.user.tag}`));
  client.on("messageCreate", (msg) => msg.guild && !msg.author.bot && message(msg).catch(erreur));
  client.on("interactionCreate", (i) => clic(i).catch(erreur));
  client.on("error", erreur);
  client.login(token).catch((e) => console.error("[quizbot] connexion impossible :", e.message));
  return client;
}

module.exports = { start, message, clic, manches };
