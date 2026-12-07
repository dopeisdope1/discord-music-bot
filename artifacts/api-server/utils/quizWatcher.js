// Surveille UN bot de quiz (QUIZ_BOT_ID) et envoie la réponse en DM au
// propriétaire (QUIZ_OWNER_ID) ; /quiz rejoue la dernière réponse en éphémère.
//
// Pourquoi deux canaux : Discord n'autorise un message éphémère QUE comme
// réponse à une interaction (commande, bouton). Un `messageCreate` ne peut donc
// pas déclencher un éphémère spontané. Le DM est le seul canal privé automatique ;
// /quiz relit simplement la réponse déjà calculée (instantané, jamais d'appel API).
//
// Ordre des filtres, du moins cher au plus cher : auteur -> salon -> contenu ->
// doublon -> seulement alors l'API. Rien d'autre que le bot de quiz n'est analysé.

const { MessageFlags } = require("discord.js");

const MAX_IMAGES = 4;
const MAX_SUIVIS = 200;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)(\?|$)/i;

/** Texte + images utiles d'un message (contenu, embeds, pièces jointes). */
function extraire(message) {
  const textes = [];
  const urls = [];
  if (message.content) textes.push(message.content);
  for (const e of message.embeds || []) {
    if (e.author?.name) textes.push(e.author.name);
    if (e.title) textes.push(e.title);
    if (e.description) textes.push(e.description);
    for (const f of e.fields || []) textes.push(`${f.name} : ${f.value}`);
    if (e.footer?.text) textes.push(e.footer.text);
    if (e.image?.url) urls.push(e.image.url);
  }
  const pieces = message.attachments?.values ? [...message.attachments.values()] : [];
  for (const a of pieces) {
    if ((a.contentType || "").startsWith("image/") || IMAGE_EXT.test(a.url || "")) urls.push(a.url);
  }
  return { text: textes.join("\n").trim(), imageUrls: [...new Set(urls)].slice(0, MAX_IMAGES) };
}

function signature({ text, imageUrls }) {
  // Les URL Discord portent un jeton de signature qui change : on ne garde que le chemin.
  return `${text}\u0000${imageUrls.map((u) => u.split("?")[0]).join("|")}`;
}

function formater({ answer, confidence }, etat) {
  if (etat === "verification") return `**${answer}** · ⏳ vérification…`;
  if (confidence < 0.5) return `**${answer}** · ❓ incertain`;
  if (confidence < 0.8) return `**${answer}** · ⚠️ probable`;
  return `**${answer}**`;
}

function creerQuiz({ client, config, solver, log = console.log, now = Date.now }) {
  const suivis = new Map(); // messageId -> { sig, controller, dm }
  let derniere = null; // { messageId, jumpUrl, resultat, at, enCours: Promise|null }
  let dmBloque = false;

  function oublierAnciens() {
    while (suivis.size > MAX_SUIVIS) suivis.delete(suivis.keys().next().value);
  }

  async function envoyerDm(suivi, contenu) {
    try {
      if (suivi.dm) {
        await suivi.dm.edit(contenu);
      } else {
        const user = await client.users.fetch(config.ownerId);
        suivi.dm = await user.send(contenu);
      }
      dmBloque = false;
    } catch (err) {
      // 50007 : DM fermés. On le dit une fois, pas à chaque question.
      if (!dmBloque) log(`[quiz] ⚠ DM impossible (${err.code || err.message}) — ouvre tes DM aux membres du serveur ; /quiz reste disponible.`);
      dmBloque = true;
    }
  }

  async function traiter(message, origine) {
    // 1. Auteur : le seul filtre qui laisse passer quelque chose.
    if (message.author?.id !== config.botId) return;
    if (config.channelIds.length && !config.channelIds.includes(message.channelId)) return;

    // 2. Contenu : rien à lire, rien à faire.
    const entree = extraire(message);
    if (!entree.text && !entree.imageUrls.length) return;

    // 3. Message trop ancien (rejoué après une reconnexion, question disparue).
    const age = now() - (message.createdTimestamp ?? now());
    if (age > config.maxAgeMs) return;

    // 4. Doublon : même message, même contenu. Une MODIFICATION (indice ajouté,
    //    question changée) a une signature différente et relance l'analyse.
    const sig = signature(entree);
    const connu = suivis.get(message.id);
    if (connu?.sig === sig) return;
    connu?.controller.abort(); // l'analyse précédente est périmée

    const controller = new AbortController();
    // Question modifiée -> nouveau DM (une édition ne notifie pas).
    const suivi = { sig, controller, dm: null };
    suivis.delete(message.id);
    suivis.set(message.id, suivi);
    oublierAnciens();

    const t0 = now();
    const entreeLog = `${origine} ${message.id} (${entree.text.length} car., ${entree.imageUrls.length} image(s))`;
    log(`[quiz] ← ${entreeLog}`);

    const courant = { messageId: message.id, jumpUrl: message.url, resultat: null, at: t0, enCours: null };
    courant.enCours = (async () => {
      try {
        const resultat = await solver.resoudre(entree, {
          signal: controller.signal,
          onProvisional: (p) => {
            if (controller.signal.aborted) return;
            courant.resultat = { ...p, provisoire: true };
            envoyerDm(suivi, formater(p, "verification") + `\n-# ${message.url}`);
          },
        });
        if (controller.signal.aborted) return;
        if (!resultat.isQuestion || !resultat.answer) {
          log(`[quiz] ignoré : ce n'est pas une question (${now() - t0}ms)`);
          if (courant.resultat?.provisoire) courant.resultat = null;
          return;
        }
        courant.resultat = resultat;
        courant.at = now();
        await envoyerDm(suivi, formater(resultat) + `\n-# ${message.url}`);
        log(`[quiz] → « ${resultat.answer} » confiance ${resultat.confidence}${resultat.verified ? " (vérifié)" : ""} en ${now() - t0}ms`);
      } catch (err) {
        if (controller.signal.aborted) return;
        log(`[quiz] ✗ échec sur ${message.id} : ${err.status ? `HTTP ${err.status} ` : ""}${err.message}`);
      } finally {
        courant.enCours = null;
      }
    })();
    derniere = courant;
    await courant.enCours;
  }

  /** Une question supprimée n'est plus d'actualité : on abandonne l'analyse. */
  function supprime(message) {
    const suivi = suivis.get(message.id);
    if (!suivi) return;
    suivi.controller.abort();
    suivis.delete(message.id);
    if (derniere?.messageId === message.id) derniere = null;
    log(`[quiz] question ${message.id} supprimée — abandon.`);
  }

  /** /quiz : réponse éphémère, lue dans le cache. */
  async function interaction(inter) {
    if (!inter.isChatInputCommand?.() || inter.commandName !== "quiz") return false;
    const ephemere = { flags: MessageFlags.Ephemeral };
    if (inter.user.id !== config.ownerId) {
      await inter.reply({ ...ephemere, content: "Commande réservée." }).catch(() => {});
      return true;
    }
    if (!derniere) {
      await inter.reply({ ...ephemere, content: "Aucune question récente." }).catch(() => {});
      return true;
    }
    const cible = derniere;
    if (cible.enCours) {
      await inter.deferReply(ephemere).catch(() => {});
      await Promise.race([cible.enCours, new Promise((r) => setTimeout(r, config.verifyTimeoutMs + 2000))]);
      const texte = cible.resultat ? formater(cible.resultat) : "Pas de réponse fiable pour cette question.";
      await inter.editReply({ content: texte }).catch(() => {});
      return true;
    }
    const secondes = Math.round((now() - cible.at) / 1000);
    const texte = cible.resultat ? `${formater(cible.resultat)}\n-# il y a ${secondes}s · ${cible.jumpUrl}` : "Pas de réponse fiable pour la dernière question.";
    await inter.reply({ ...ephemere, content: texte }).catch(() => {});
    return true;
  }

  /** Enregistre /quiz sur chaque serveur (idempotent, ne touche à aucune autre commande). */
  async function enregistrerCommande(guild) {
    try {
      const existantes = await guild.commands.fetch();
      if (existantes.some((c) => c.name === "quiz")) return;
      await guild.commands.create({ name: "quiz", description: "Dernière réponse du quiz (visible par toi seul)" });
      log(`[quiz] /quiz enregistrée sur ${guild.name}`);
    } catch (err) {
      log(`[quiz] ⚠ /quiz non enregistrée sur ${guild.name} : ${err.message} (le bot a besoin du scope applications.commands)`);
    }
  }

  /** Vérifie, au démarrage, que les modèles configurés existent vraiment pour cette clé. */
  async function verifierModeles(apiClient) {
    for (const id of new Set([config.model, config.verifyModel])) {
      try {
        const m = await apiClient.models.retrieve(id);
        const vision = m.capabilities?.image_input?.supported;
        log(`[quiz] modèle ${m.id} disponible${vision === false ? " — ⚠ SANS lecture d'images" : ""}${m.max_input_tokens ? ` (contexte ${m.max_input_tokens})` : ""}`);
      } catch (err) {
        log(`[quiz] ⚠ modèle ${id} INDISPONIBLE : ${err.status ? `HTTP ${err.status} ` : ""}${err.message} — corrige QUIZ_MODEL / QUIZ_VERIFY_MODEL ou la clé API.`);
      }
    }
  }

  return { traiter, supprime, interaction, enregistrerCommande, verifierModeles, _etat: () => ({ suivis, derniere }) };
}

module.exports = { creerQuiz, extraire, signature, formater };
