// Configuration du système de réponses automatiques aux quiz.
//
// Tout vient du .env (jamais du dépôt). Le système est INACTIF tant que
// QUIZ_BOT_ID, QUIZ_OWNER_ID et ANTHROPIC_API_KEY ne sont pas tous renseignés :
// sans eux, le bot se comporte exactement comme avant.

function liste(valeur) {
  return String(valeur || "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function nombre(valeur, defaut, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(valeur);
  return Number.isFinite(n) && n >= min && n <= max ? n : defaut;
}

/** Lit la config à chaque appel (testable : on peut injecter un faux env). */
function lireConfig(env = process.env) {
  const config = {
    botId: String(env.QUIZ_BOT_ID || "").trim(),
    ownerId: String(env.QUIZ_OWNER_ID || "").trim(),
    channelIds: liste(env.QUIZ_CHANNEL_IDS),
    apiKey: String(env.ANTHROPIC_API_KEY || "").trim(),
    // Modèle rapide pour la 1re passe (lecture de l'image + réponse).
    model: String(env.QUIZ_MODEL || "claude-haiku-5-5").trim(),
    // Modèle de la passe de vérification (recherche web), lancée seulement si
    // la confiance de la 1re passe est faible.
    verifyModel: String(env.QUIZ_VERIFY_MODEL || "claude-sonnet-5-5").trim(),
    // En dessous de ce seuil (0-1), on vérifie avant de répondre « sûr ».
    confidenceThreshold: nombre(env.QUIZ_CONFIDENCE, 0.85, { min: 0, max: 1 }),
    timeoutMs: nombre(env.QUIZ_TIMEOUT_MS, 15000, { min: 2000, max: 120000 }),
    verifyTimeoutMs: nombre(env.QUIZ_VERIFY_TIMEOUT_MS, 30000, { min: 2000, max: 180000 }),
    // Une question plus vieille que ça n'est plus traitée (elle a disparu).
    maxAgeMs: nombre(env.QUIZ_MAX_AGE_MS, 120000, { min: 5000 }),
    debug: env.QUIZ_DEBUG === "true",
  };
  config.manquants = [
    !config.botId && "QUIZ_BOT_ID",
    !config.ownerId && "QUIZ_OWNER_ID",
    !config.apiKey && "ANTHROPIC_API_KEY",
  ].filter(Boolean);
  config.actif = config.manquants.length === 0;
  return config;
}

module.exports = { lireConfig };
