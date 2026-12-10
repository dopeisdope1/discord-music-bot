// Bot "confession" autonome — même système que "&confess" du bot de gestion
// (utils/confessions.js, réutilisé SANS aucune modification), mais sur sa
// propre application Discord, avec son propre token.
//
// Lancement : node confession-bot.js (pm2 : app "confession-bot").
// Config (variables d'env, ou fichier .env.confession dans ce dossier) :
//   CONFESSION_BOT_TOKEN  token du bot (JAMAIS dans le dépôt)
//   CONFESSION_PREFIX     préfixe des commandes setup/validation (défaut "!!")
//   CONFESSION_DATA_DIR   dossier des données (défaut ./data-confession) —
//                         séparé de celui du bot de gestion pour ne jamais
//                         écrire dans les mêmes fichiers.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env.confession") });

process.env.DATA_DIR = process.env.CONFESSION_DATA_DIR || path.join(__dirname, "data-confession");

// Le préfixe est fixé AVANT de charger confessions.js, qui récupère
// getPrefixes à l'import. Évite que ce bot réponde aux mêmes commandes
// que le bot de gestion (préfixe "," en production).
const PREFIX = process.env.CONFESSION_PREFIX || "!!";
const prefixStore = require("./utils/prefixStore");
prefixStore.getPrefixes = () => ({ musicMod: PREFIX });

const { Client, GatewayIntentBits } = require("discord.js");
const { handleConfessTextCommand, handleConfessInteraction, CUSTOM_ID } = require("./utils/confessions");

const token = process.env.CONFESSION_BOT_TOKEN;
if (!token) {
  console.error("[confession-bot] CONFESSION_BOT_TOKEN manquant — voir .env.confession");
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

client.once("ready", () => {
  console.log(`[confession-bot] connecté en tant que ${client.user.tag} (préfixe ${PREFIX})`);
});

client.on("interactionCreate", (interaction) => {
  if (!interaction.customId?.startsWith(`${CUSTOM_ID}:`)) return;
  handleConfessInteraction(interaction).catch((err) => console.error("[confessions]", err));
});

client.on("messageCreate", (message) => {
  handleConfessTextCommand(client, message).catch((err) => console.error("[confessions]", err));
});

client.login(token).catch((err) => {
  console.error("[confession-bot] connexion à Discord impossible :", err.message);
  process.exit(1);
});
