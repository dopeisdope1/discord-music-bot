// Bot de statistiques (préfixe s?), avec son propre token (STATBOT_TOKEN).
const {
  Client, GatewayIntentBits, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, AttachmentBuilder, ChannelType, Events,
} = require("discord.js");
const store = require("./store");
const { dessiner, TOPS } = require("./vues");

const PREFIXE = process.env.STATBOT_PREFIX || "s?";
const LOOKBACK = 14;
const ALIAS = {
  u: "u", user: "u", me: "u", m: "u",
  s: "s", server: "s", serveur: "s",
  c: "c", channel: "c", salon: "c",
  r: "r", role: "r",
  t: "t", top: "t",
  i: "invites", invites: "invites",
  e: "emoji", emoji: "emoji", emojis: "emoji",
};

const AIDE = [
  `**Statistiques**`,
  `\`${PREFIXE}u [@membre]\` stats d'un membre`,
  `\`${PREFIXE}s\` stats du serveur`,
  `\`${PREFIXE}c [#salon]\` stats d'un salon`,
  `\`${PREFIXE}r @rôle\` stats d'un rôle`,
  `\`${PREFIXE}t\` tops (menu déroulant)`,
  `\`${PREFIXE}i\` top inviteurs  •  \`${PREFIXE}e\` top emojis`,
  `Ajoute un nombre pour la période (1 à 30) : \`${PREFIXE}t 30\``,
  ``,
  `**Autres**`,
  `\`${PREFIXE}invite\` \`${PREFIXE}privacy\` \`${PREFIXE}ping\` \`${PREFIXE}help\``,
].join("\n");

// État d'une carte, gardé dans l'identifiant des boutons : ils marchent encore
// après un redémarrage.
const coder = (q, action) => ["sb", q.auteur, q.type, q.cible || "-", q.jours, q.mode, q.top, action].join(":");
function decoder(id) {
  const [, auteur, type, cible, jours, mode, top, action] = id.split(":");
  return { q: { auteur, type, cible: cible === "-" ? null : cible, jours: Number(jours), mode, top }, action };
}

function composants(q, choixPeriode = false) {
  const bouton = (action, emoji, label, style = ButtonStyle.Secondary) => {
    const b = new ButtonBuilder().setCustomId(coder(q, action)).setStyle(style);
    if (emoji) b.setEmoji(emoji);
    if (label) b.setLabel(label);
    return b;
  };
  if (choixPeriode) {
    return [new ActionRowBuilder().addComponents(
      bouton("retour", "◀️"),
      ...[1, 7, 14, 30].map((j) => bouton(`j${j}`, null, `${j}j`, ButtonStyle.Primary)),
    )];
  }
  const rangees = [];
  if (q.type === "t") {
    rangees.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(coder(q, "menu")).addOptions(
        Object.entries(TOPS).map(([value, [label]]) => ({ value, label, default: value === q.top })),
      ),
    ));
  }
  const boutons = q.type === "t" ? [] : [bouton("vue", q.mode === "graph" ? "📋" : "📈")];
  rangees.push(new ActionRowBuilder().addComponents(...boutons, bouton("periode", "🕒"), bouton("maj", "🔄")));
  return rangees;
}

const jma = (d) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

async function contexte(guild, q) {
  const noms = {
    user: (id) => guild.members.cache.get(id)?.user.username || store.nom(guild.id, id) || "membre parti",
    salon: (id) => `#${guild.channels.cache.get(id)?.name || "supprimé"}`,
    code: (c) => c,
    emoji: (e) => e,
  };
  const icone = guild.iconURL({ extension: "png", size: 128 });
  if (q.type === "u") {
    const membre = await guild.members.fetch(q.cible).catch(() => null);
    const user = membre?.user || (await guild.client.users.fetch(q.cible));
    return {
      noms, titre: user.username, avatar: user.displayAvatarURL({ extension: "png", size: 128 }),
      badges: [{ label: "Compte créé le", valeur: jma(user.createdAt) }, ...(membre?.joinedAt ? [{ label: "Arrivé le", valeur: jma(membre.joinedAt) }] : [])],
    };
  }
  const commun = { noms, avatar: icone, badges: [{ label: "Créé le", valeur: jma(guild.createdAt) }, { label: "Membres", valeur: String(guild.memberCount) }] };
  if (q.type === "c") return { ...commun, titre: noms.salon(q.cible) };
  if (q.type === "r") {
    const role = guild.roles.cache.get(q.cible);
    return { ...commun, titre: `@${role?.name || "rôle supprimé"}`, membres: new Set(role?.members.keys()) };
  }
  return { ...commun, titre: guild.name };
}

async function message(guild, q, choixPeriode) {
  compterVocal(guild.client);
  const png = await dessiner({ ...q, guildId: guild.id }, await contexte(guild, q));
  return { files: [new AttachmentBuilder(png, { name: "stats.png" })], components: composants(q, choixPeriode), attachments: [] };
}

// --- Vocal : on ajoute le temps écoulé à chaque mouvement et chaque minute ---
const sessions = new Map(); // "serveur:membre" -> { salon, depuis, nom }

function compterVocal() {
  const t = Date.now();
  for (const [cle, s] of sessions) {
    const [g, u] = cle.split(":");
    store.vocal(g, u, s.salon, Math.round((t - s.depuis) / 1000), s.nom);
    s.depuis = t;
  }
}

function suivre(etat) {
  if (!etat.member || etat.member.user.bot) return;
  const cle = `${etat.guild.id}:${etat.id}`;
  if (etat.channelId && etat.channelId !== etat.guild.afkChannelId) {
    sessions.set(cle, { salon: etat.channelId, depuis: Date.now(), nom: etat.member.user.username });
  } else sessions.delete(cle);
}

// --- Invitations : on compare les compteurs à chaque arrivée ---
const invitations = new Map();
async function lireInvitations(guild) {
  const l = await guild.invites.fetch().catch(() => null); // permission « Gérer le serveur »
  if (!l) return null;
  const avant = invitations.get(guild.id);
  invitations.set(guild.id, new Map(l.map((i) => [i.code, i.uses])));
  return { l, avant };
}

function emojisDe(texte) {
  const perso = [...texte.matchAll(/<a?:(\w+):\d+>/g)].map((m) => `:${m[1]}:`);
  const unicode = texte.match(/\p{Extended_Pictographic}/gu) || [];
  return [...perso, ...unicode.filter((e) => !"©®™".includes(e))].slice(0, 20);
}

async function commande(msg) {
  const [nom = "", ...args] = msg.content.slice(PREFIXE.length).trim().split(/\s+/);
  const n = nom.toLowerCase();
  if (n === "help" || n === "h" || n === "faq" || n === "") return msg.reply(AIDE);
  if (n === "ping") return msg.reply(`🏓 ${Math.round(msg.client.ws.ping)} ms`);
  if (n === "invite" || n === "links") {
    const lien = msg.client.generateInvite({
      scopes: ["bot"],
      permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageGuild],
    });
    return msg.reply(`Invite-moi : <${lien}>`);
  }
  if (n === "privacy") {
    return msg.reply(store.basculerPrivacy(msg.author.id)
      ? "🔒 Tes stats sont effacées et ne sont plus enregistrées."
      : "✅ Tes stats sont de nouveau enregistrées.");
  }
  const cmd = ALIAS[n];
  if (!cmd) return;

  const nombre = args.find((a) => /^\d{1,2}$/.test(a));
  const q = { auteur: msg.author.id, type: cmd, cible: null, jours: Math.min(30, Math.max(1, Number(nombre) || LOOKBACK)), mode: "card", top: "overview" };
  if (cmd === "invites") Object.assign(q, { type: "t", top: "invm" });
  if (cmd === "emoji") Object.assign(q, { type: "t", top: "emoji" });
  const cherche = args.filter((a) => a !== nombre).join(" ").toLowerCase();
  const id = cherche.match(/\d{15,}/)?.[0];
  const par = (cache, cle) => cache.get(id) || (cherche && cache.find((x) => cle(x)?.toLowerCase() === cherche.replace(/^[@#]/, "")));

  if (q.type === "u") {
    q.cible = id || (cherche ? par(msg.guild.members.cache, (m) => m.user.username)?.id : msg.author.id);
    if (!q.cible || !(await msg.client.users.fetch(q.cible).catch(() => null))) return msg.reply("Membre introuvable.");
  }
  if (q.type === "c") {
    const salon = cherche ? par(msg.guild.channels.cache, (c) => c.name) : msg.channel;
    // Pas de stats d'un salon que le demandeur ne voit pas.
    if (!salon || salon.type === ChannelType.GuildCategory || !salon.permissionsFor(msg.member)?.has(PermissionFlagsBits.ViewChannel)) return msg.reply("Salon introuvable.");
    q.cible = salon.id;
  }
  if (q.type === "r") {
    const role = par(msg.guild.roles.cache, (x) => x.name);
    if (!role) return msg.reply(`Utilise : \`${PREFIXE}r @rôle\``);
    q.cible = role.id;
  }
  await msg.channel.sendTyping().catch(() => {});
  const contenu = await message(msg.guild, q);
  delete contenu.attachments;
  return msg.reply(contenu);
}

async function clic(i) {
  if (!i.customId?.startsWith("sb:")) return;
  const { q, action } = decoder(i.customId);
  if (i.user.id !== q.auteur) return i.reply({ content: "Fais ta propre commande 🙂", flags: 64 });
  if (action === "periode") return i.update({ components: composants(q, true) });
  if (action === "retour") return i.update({ components: composants(q) });
  if (action === "vue") q.mode = q.mode === "graph" ? "card" : "graph";
  if (action === "menu") q.top = i.values[0];
  if (/^j\d+$/.test(action)) q.jours = Number(action.slice(1));
  await i.deferUpdate();
  await i.editReply(await message(i.guild, q));
}

function start(token) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites,
    ],
    allowedMentions: { parse: [], repliedUser: false },
  });
  const erreur = (e) => console.error("[statbot]", e?.stack || e);

  client.once(Events.ClientReady, async () => {
    console.log(`[statbot] connecté : ${client.user.tag}`);
    for (const guild of client.guilds.cache.values()) {
      for (const etat of guild.voiceStates.cache.values()) suivre(etat);
      await lireInvitations(guild);
    }
  });
  client.on("messageCreate", (msg) => {
    if (!msg.guild || msg.author.bot) return;
    store.message(msg.guild.id, msg.author.id, msg.channelId, msg.author.username);
    store.emoji(msg.guild.id, msg.author.id, emojisDe(msg.content));
    if (msg.content.toLowerCase().startsWith(PREFIXE)) commande(msg).catch(erreur);
  });
  client.on("voiceStateUpdate", (avant, apres) => {
    if (avant.channelId === apres.channelId) return;
    compterVocal();
    suivre(apres);
  });
  client.on("guildMemberAdd", async (membre) => {
    const r = await lireInvitations(membre.guild).catch(erreur);
    const utilisee = r?.avant && r.l.find((i) => i.uses > (r.avant.get(i.code) || 0));
    if (utilisee) store.invitation(membre.guild.id, utilisee.inviterId, utilisee.code, utilisee.inviter?.username);
  });
  client.on("inviteCreate", (i) => invitations.get(i.guild?.id)?.set(i.code, i.uses || 0));
  client.on("interactionCreate", (i) => clic(i).catch(erreur));
  client.on("error", erreur);

  setInterval(() => { compterVocal(); store.flush(); }, 60_000).unref();
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { compterVocal(); store.flush(); });

  // Un token faux ne doit pas faire tomber le bot principal.
  client.login(token).catch((e) => console.error("[statbot] connexion impossible :", e.message));
  return client;
}

module.exports = { start, commande, clic, emojisDe, decoder, composants };
