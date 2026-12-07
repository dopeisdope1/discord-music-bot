// Branche le système de quiz sur le client Discord, via ses PROPRES listeners :
// aucun gestionnaire existant n'est modifié. Inactif (un simple log) tant que
// QUIZ_BOT_ID, QUIZ_OWNER_ID et ANTHROPIC_API_KEY ne sont pas tous définis.

const Anthropic = require("@anthropic-ai/sdk");
const { lireConfig } = require("./quizConfig");
const { creerSolver } = require("./quizSolver");
const { creerQuiz } = require("./quizWatcher");

module.exports = function installerQuiz(client, env = process.env) {
  const config = lireConfig(env);
  if (!config.actif) {
    console.log(`[quiz] désactivé (variable(s) manquante(s) : ${config.manquants.join(", ")}).`);
    return null;
  }

  const apiClient = new (Anthropic.default || Anthropic)({ apiKey: config.apiKey });
  const solver = creerSolver({ client: apiClient, config, log: console.log });
  const quiz = creerQuiz({ client, config, solver, log: console.log });

  const garde = (nom) => (err) => console.error(`[quiz] ${nom} :`, err);
  client.on("messageCreate", (m) => quiz.traiter(m, "nouveau").catch(garde("messageCreate")));
  // Le bot de quiz édite parfois sa question (indices, compte à rebours).
  client.on("messageUpdate", async (_avant, apres) => {
    try {
      const m = apres.partial ? await apres.fetch() : apres;
      await quiz.traiter(m, "modifié");
    } catch (err) {
      garde("messageUpdate")(err);
    }
  });
  client.on("messageDelete", (m) => quiz.supprime(m));
  client.on("interactionCreate", (i) => quiz.interaction(i).catch(garde("interaction")));
  client.on("guildCreate", (g) => quiz.enregistrerCommande(g));
  client.once("ready", () => {
    console.log(`[quiz] actif — surveille ${config.botId}${config.channelIds.length ? ` dans ${config.channelIds.length} salon(s)` : ""}, DM vers ${config.ownerId}.`);
    for (const g of client.guilds.cache.values()) quiz.enregistrerCommande(g);
    quiz.verifierModeles(apiClient);
  });
  return quiz;
};
