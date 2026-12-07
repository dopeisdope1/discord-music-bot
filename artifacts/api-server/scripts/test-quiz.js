/**
 * Tests du système de quiz — aucun appel réseau : faux client Anthropic, faux
 * client Discord, faux messages.
 * Lancement : node scripts/test-quiz.js
 */
const assert = require("assert");
const { lireConfig } = require("../utils/quizConfig");
const { creerSolver, parseJson, memeReponse } = require("../utils/quizSolver");
const { creerQuiz, extraire } = require("../utils/quizWatcher");

let ok = 0;
async function cas(nom, fn) {
  try {
    await fn();
    ok++;
    console.log(`  ok — ${nom}`);
  } catch (err) {
    console.error(`  ÉCHEC — ${nom}\n    ${err.stack}`);
    process.exitCode = 1;
  }
}

const ENV = { QUIZ_BOT_ID: "100", QUIZ_OWNER_ID: "200", ANTHROPIC_API_KEY: "sk-test" };
const config = lireConfig(ENV);
const rep = (obj, extra = {}) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(obj) }], usage: {}, ...extra });
const J = (answer, confidence, is_question = true) => ({ is_question, question: "Q ?", answer, confidence });

/** Faux client Anthropic : file d'équipes de réponses, journal des appels. */
function fauxApi(...reponses) {
  const appels = [];
  return {
    appels,
    messages: {
      create: async (params) => {
        appels.push(params);
        const r = reponses.shift();
        if (r instanceof Error) throw r;
        return typeof r === "function" ? r(params) : r;
      },
    },
  };
}

function fauxDiscord() {
  const envoyes = [];
  const user = { send: async (c) => { const m = { c, edit: async (n) => { m.c = n; } }; envoyes.push(m); return m; } };
  return { envoyes, client: { users: { fetch: async () => user } } };
}

let seq = 0;
function msg(extra = {}) {
  return { id: String(++seq), channelId: "c1", url: "https://discord/x", createdTimestamp: Date.now(), author: { id: "100" }, content: "Combien d'arêtes a un cube ?", embeds: [], attachments: new Map(), ...extra };
}

(async () => {
  await cas("config : inactive sans variables, active avec", () => {
    assert.deepStrictEqual(lireConfig({}).manquants, ["QUIZ_BOT_ID", "QUIZ_OWNER_ID", "ANTHROPIC_API_KEY"]);
    assert.strictEqual(config.actif, true);
    assert.strictEqual(config.model, "claude-haiku-5-5");
  });

  await cas("parseJson tolère le bavardage et les ```", () => {
    assert.strictEqual(parseJson('Voici:\n```json\n{"a":1}\n```').a, 1);
    assert.strictEqual(parseJson("rien"), null);
  });

  await cas("memeReponse ignore casse/accents/ponctuation", () => {
    assert.ok(memeReponse("Spike Spiegel", "spike  spiegel."));
    assert.ok(!memeReponse("12", "13"));
  });

  await cas("extraire : texte, embed, pièce jointe et image d'embed", () => {
    const e = extraire(msg({
      content: "Q",
      embeds: [{ title: "T", description: "D", fields: [{ name: "Indice", value: "5 lettres" }], image: { url: "https://i/e.png?x=1" } }],
      attachments: new Map([["a", { url: "https://i/a.png", contentType: "image/png" }], ["b", { url: "https://i/b.txt", contentType: "text/plain" }]]),
    }));
    assert.ok(e.text.includes("Indice : 5 lettres"));
    assert.deepStrictEqual(e.imageUrls, ["https://i/e.png?x=1", "https://i/a.png"]);
  });

  await cas("solver : confiance haute -> une seule requête, pas de recherche web", async () => {
    const api = fauxApi(rep(J("12", 0.97)));
    const r = await creerSolver({ client: api, config }).resoudre({ text: "Combien d'arêtes a un cube ?", imageUrls: [] });
    assert.strictEqual(r.answer, "12");
    assert.strictEqual(api.appels.length, 1);
    assert.strictEqual(api.appels[0].model, "claude-haiku-5-5");
    assert.strictEqual(api.appels[0].tools, undefined);
    assert.strictEqual(r.verified, false);
  });

  await cas("solver : image envoyée par URL", async () => {
    const api = fauxApi(rep(J("Spike Spiegel", 0.95)));
    await creerSolver({ client: api, config }).resoudre({ text: "", imageUrls: ["https://cdn/q.png"] });
    const blocs = api.appels[0].messages[0].content;
    assert.deepStrictEqual(blocs[0], { type: "image", source: { type: "url", url: "https://cdn/q.png" } });
  });

  await cas("solver : confiance faible -> vérification web + callback provisoire", async () => {
    const api = fauxApi(rep(J("Paris", 0.4)), rep(J("Lyon", 0.9)));
    let prov = null;
    const r = await creerSolver({ client: api, config }).resoudre({ text: "Q", imageUrls: [] }, { onProvisional: (p) => (prov = p) });
    assert.strictEqual(prov.answer, "Paris");
    assert.strictEqual(api.appels.length, 2);
    assert.strictEqual(api.appels[1].model, "claude-sonnet-5-5");
    assert.strictEqual(api.appels[1].tools[0].name, "web_search");
    assert.strictEqual(r.answer, "Lyon");
    assert.strictEqual(r.verified, true);
  });

  await cas("solver : deux passes d'accord -> confiance relevée", async () => {
    const api = fauxApi(rep(J("Paris", 0.5)), rep(J("paris", 0.7)));
    const r = await creerSolver({ client: api, config }).resoudre({ text: "Q", imageUrls: [] });
    assert.ok(r.confidence >= config.confidenceThreshold, `confiance ${r.confidence}`);
  });

  await cas("solver : vérification en échec -> on garde la piste rapide", async () => {
    const api = fauxApi(rep(J("Paris", 0.4)), new Error("boom"));
    const r = await creerSolver({ client: api, config }).resoudre({ text: "Q", imageUrls: [] });
    assert.strictEqual(r.answer, "Paris");
    assert.strictEqual(r.verified, false);
  });

  await cas("solver : URL d'image refusée (400) -> repli base64", async () => {
    const e400 = Object.assign(new Error("url"), { status: 400 });
    const api = fauxApi(e400, rep(J("X", 0.95)));
    const fetchImpl = async () => ({ ok: true, headers: { get: () => "image/png" }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
    const r = await creerSolver({ client: api, config, fetchImpl }).resoudre({ text: "", imageUrls: ["https://cdn/q.png"] });
    assert.strictEqual(r.answer, "X");
    assert.strictEqual(api.appels[1].messages[0].content[0].source.type, "base64");
  });

  await cas("solver : pause_turn -> reprise ; refus -> erreur", async () => {
    const api = fauxApi({ stop_reason: "pause_turn", content: [{ type: "text", text: "..." }] }, rep(J("A", 0.95)));
    assert.strictEqual((await creerSolver({ client: api, config }).resoudre({ text: "Q", imageUrls: [] })).answer, "A");
    const refus = fauxApi({ stop_reason: "refusal", content: [] });
    await assert.rejects(creerSolver({ client: refus, config }).resoudre({ text: "Q", imageUrls: [] }), /refus/);
  });

  // ---- Watcher ----
  const faux = (solveur, discord = fauxDiscord()) => ({
    discord,
    quiz: creerQuiz({ client: discord.client, config, solver: { resoudre: solveur }, log: () => {} }),
  });

  await cas("watcher : ignore les autres auteurs, les salons non listés, les messages vides", async () => {
    let appels = 0;
    const { quiz, discord } = faux(async () => { appels++; return { isQuestion: true, answer: "1", confidence: 1 }; });
    await quiz.traiter(msg({ author: { id: "999" } }), "nouveau");
    await quiz.traiter(msg({ content: "" }), "nouveau");
    const strict = creerQuiz({ client: discord.client, config: { ...config, channelIds: ["autre"] }, solver: { resoudre: async () => { appels++; } }, log: () => {} });
    await strict.traiter(msg(), "nouveau");
    assert.strictEqual(appels, 0);
  });

  await cas("watcher : question -> DM court avec la réponse", async () => {
    const { quiz, discord } = faux(async () => ({ isQuestion: true, answer: "12", confidence: 0.97 }));
    await quiz.traiter(msg(), "nouveau");
    assert.strictEqual(discord.envoyes.length, 1);
    assert.ok(discord.envoyes[0].c.startsWith("**12**"));
  });

  await cas("watcher : doublon (même message, même contenu) ignoré ; modification retraitée", async () => {
    let n = 0;
    const { quiz, discord } = faux(async () => ({ isQuestion: true, answer: String(++n), confidence: 1 }));
    const m = msg();
    await quiz.traiter(m, "nouveau");
    await quiz.traiter(m, "modifié"); // embed résolu par Discord, contenu identique
    assert.strictEqual(n, 1);
    await quiz.traiter({ ...m, content: m.content + " (indice : 2 chiffres)" }, "modifié");
    assert.strictEqual(n, 2);
    assert.strictEqual(discord.envoyes.length, 2); // nouveau DM, donc notification
  });

  await cas("watcher : message qui n'est pas une question -> aucun DM", async () => {
    const { quiz, discord } = faux(async () => ({ isQuestion: false, answer: "", confidence: 0 }));
    await quiz.traiter(msg({ content: "Bravo à Jean !" }), "nouveau");
    assert.strictEqual(discord.envoyes.length, 0);
  });

  await cas("watcher : réponse provisoire puis DM édité avec la version vérifiée", async () => {
    const { quiz, discord } = faux(async (_e, { onProvisional }) => {
      onProvisional({ answer: "Paris", confidence: 0.4 });
      await new Promise((r) => setTimeout(r, 5));
      return { isQuestion: true, answer: "Lyon", confidence: 0.9, verified: true };
    });
    await quiz.traiter(msg(), "nouveau");
    assert.strictEqual(discord.envoyes.length, 1);
    assert.ok(discord.envoyes[0].c.startsWith("**Lyon**"), discord.envoyes[0].c);
  });

  await cas("watcher : question supprimée en cours d'analyse -> aucun DM", async () => {
    let debloquer;
    const { quiz, discord } = faux(() => new Promise((r) => (debloquer = r)));
    const m = msg();
    const p = quiz.traiter(m, "nouveau");
    quiz.supprime(m);
    debloquer({ isQuestion: true, answer: "X", confidence: 1 });
    await p;
    assert.strictEqual(discord.envoyes.length, 0);
  });

  await cas("watcher : message trop ancien ignoré", async () => {
    let n = 0;
    const { quiz } = faux(async () => { n++; return { isQuestion: true, answer: "1", confidence: 1 }; });
    await quiz.traiter(msg({ createdTimestamp: Date.now() - 10 * 60_000 }), "nouveau");
    assert.strictEqual(n, 0);
  });

  await cas("watcher : erreur du solver -> pas de plantage, pas de DM", async () => {
    const { quiz, discord } = faux(async () => { throw new Error("API en panne"); });
    await quiz.traiter(msg(), "nouveau");
    assert.strictEqual(discord.envoyes.length, 0);
  });

  await cas("watcher : DM fermés -> pas de plantage", async () => {
    const client = { users: { fetch: async () => ({ send: async () => { throw Object.assign(new Error("x"), { code: 50007 }); } }) } };
    const quiz = creerQuiz({ client, config, solver: { resoudre: async () => ({ isQuestion: true, answer: "1", confidence: 1 }) }, log: () => {} });
    await quiz.traiter(msg(), "nouveau");
  });

  await cas("/quiz : propriétaire seulement, éphémère, lit le cache", async () => {
    const { quiz } = faux(async () => ({ isQuestion: true, answer: "12", confidence: 0.97 }));
    const inter = (id) => {
      const rec = { reponses: [] };
      return Object.assign(rec, {
        isChatInputCommand: () => true, commandName: "quiz", user: { id },
        reply: async (o) => rec.reponses.push(o), deferReply: async () => {}, editReply: async (o) => rec.reponses.push(o),
      });
    };
    const vide = inter("200");
    await quiz.interaction(vide);
    assert.ok(/Aucune question/.test(vide.reponses[0].content));
    await quiz.traiter(msg(), "nouveau");
    const etranger = inter("555");
    await quiz.interaction(etranger);
    assert.ok(/réservée/.test(etranger.reponses[0].content));
    const moi = inter("200");
    assert.strictEqual(await quiz.interaction(moi), true);
    assert.ok(moi.reponses[0].content.startsWith("**12**"));
    assert.ok(moi.reponses[0].flags, "doit être éphémère");
    assert.strictEqual(await quiz.interaction({ isChatInputCommand: () => true, commandName: "autre" }), false);
  });

  console.log(`\n${ok} test(s) réussis${process.exitCode ? " — AVEC ÉCHECS" : ""}`);
})();
