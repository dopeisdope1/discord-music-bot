// Résolution des questions de quiz via l'API Claude (vision + recherche web).
//
// Deux passes, pour que la rapidité passe avant tout SANS inventer :
//   1. Passe rapide (QUIZ_MODEL, sans outil) : lit l'image/le texte, comprend la
//      question, répond et ESTIME sa confiance. Une seule requête : pas d'étape
//      OCR séparée. Si la confiance atteint le seuil, c'est terminé.
//   2. Passe de vérification (QUIZ_VERIFY_MODEL + recherche web), seulement si
//      la confiance est faible. La réponse provisoire est annoncée entre-temps
//      (callback onProvisional) pour ne pas faire attendre.
//
// Le client Anthropic est injectable : les tests n'appellent jamais l'API.

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // limite de l'API par image
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const SYSTEM = `Tu es un moteur de réponse à des quiz Discord (culture générale, géographie, histoire, sciences, anime/manga, cinéma/séries, jeux vidéo, musique, littérature, sport, etc.).
On te donne le contenu d'un message d'un bot de quiz : texte, embed et/ou images (souvent une capture contenant uniquement la question). Lis attentivement TOUT le texte des images.

Réponds UNIQUEMENT par un objet JSON, sans texte autour :
{"is_question": boolean, "question": string, "answer": string, "confidence": number}

Règles :
- is_question = false si le message n'est PAS une question à résoudre (annonce, résultat, score, classement, « bravo », règles, message vide). Dans ce cas answer = "" et confidence = 0.
- question = la question reconnue, recopiée fidèlement (indices inclus s'il y en a).
- answer = la réponse seule : un mot, un nombre ou un nom. Aucune phrase, aucune explication. Si la question propose des choix (A/B/C, 1/2/3), donne le choix exact tel qu'affiché (lettre + texte si les deux sont visibles). Exploite les indices (nombre de lettres, première lettre, catégorie) pour désambiguïser.
- Pour une question ambiguë, donne la réponse la plus probable dans le contexte du quiz.
- confidence entre 0 et 1 : ta probabilité réelle que la réponse soit exacte. N'invente JAMAIS : si tu ne sais pas, mets une confiance basse (< 0,5) et ta meilleure piste.
- Langue de la réponse : celle de la question.`;

const VERIFY_SUFFIX = `

Une première analyse propose la réponse « {ANSWER} » avec une confiance faible. Vérifie-la avec une recherche web (sources fiables : Wikipédia, sites officiels, fandoms reconnus) puis donne la réponse finale au même format JSON. Si la recherche contredit la première réponse, corrige-la. Si rien de fiable n'est trouvé, garde une confiance basse.`;

/** Extrait le premier objet JSON d'une réponse texte (tolère ``` et du bavardage). */
function parseJson(text) {
  if (!text) return null;
  const debut = text.indexOf("{");
  const fin = text.lastIndexOf("}");
  if (debut === -1 || fin <= debut) return null;
  try {
    return JSON.parse(text.slice(debut, fin + 1));
  } catch {
    return null;
  }
}

function normaliser(brut) {
  if (!brut || typeof brut !== "object") return null;
  const confiance = Number(brut.confidence);
  return {
    isQuestion: brut.is_question !== false,
    question: String(brut.question || "").trim(),
    answer: String(brut.answer ?? "").trim(),
    confidence: Number.isFinite(confiance) ? Math.min(1, Math.max(0, confiance)) : 0,
  };
}

function memeReponse(a, b) {
  const n = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return n(a) !== "" && n(a) === n(b);
}

function creerSolver({ client, config, fetchImpl = globalThis.fetch, log = () => {} }) {
  /** Télécharge une image pour la repasser en base64 (secours si l'URL est refusée). */
  async function telechargerImage(url, signal) {
    const res = await fetchImpl(url, { signal });
    if (!res.ok) throw new Error(`téléchargement image ${res.status}`);
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) throw new Error(`type d'image non supporté (${type || "inconnu"})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES) throw new Error("image > 5 Mo");
    return { type: "image", source: { type: "base64", media_type: type, data: buf.toString("base64") } };
  }

  function contenuUtilisateur(entree, extra, imagesBlocs) {
    const blocs = [...imagesBlocs];
    const texte = entree.text?.trim()
      ? `Contenu du message du bot de quiz :\n${entree.text.trim()}`
      : "Le message ne contient pas de texte : la question est dans l'image.";
    blocs.push({ type: "text", text: texte + (extra || "") });
    return blocs;
  }

  /** Une requête (avec reprise si l'API demande de continuer un tour d'outil). */
  async function demander({ model, system, content, tools, maxTokens, timeoutMs, signal }) {
    const messages = [{ role: "user", content }];
    for (let tour = 0; tour < 4; tour++) {
      const reponse = await client.messages.create(
        {
          model,
          max_tokens: maxTokens,
          system,
          messages,
          // Effort bas : on veut la vitesse ; la passe de vérification compense par la recherche.
          output_config: { effort: "low" },
          ...(tools ? { tools } : {}),
        },
        { signal, timeout: timeoutMs, maxRetries: 1 }
      );
      if (reponse.stop_reason === "refusal") throw new Error("requête refusée par le modèle");
      if (reponse.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: reponse.content });
        continue;
      }
      const texte = reponse.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const analyse = normaliser(parseJson(texte));
      if (!analyse) throw new Error("réponse du modèle illisible");
      return { ...analyse, usage: reponse.usage };
    }
    throw new Error("trop de tours de recherche");
  }

  /**
   * @param {{text:string, imageUrls:string[]}} entree
   * @param {{signal?:AbortSignal, onProvisional?:(r:object)=>void}} options
   * @returns {Promise<{isQuestion:boolean, question:string, answer:string, confidence:number, verified:boolean}>}
   */
  async function resoudre(entree, { signal, onProvisional } = {}) {
    const t0 = Date.now();
    // Passe 1 : images par URL (rien à télécharger, le plus rapide).
    let blocs = entree.imageUrls.map((url) => ({ type: "image", source: { type: "url", url } }));
    const base1 = { model: config.model, system: SYSTEM, maxTokens: 400, timeoutMs: config.timeoutMs, signal };
    let rapide;
    try {
      rapide = await demander({ ...base1, content: contenuUtilisateur(entree, "", blocs) });
    } catch (err) {
      // L'API n'a pas pu récupérer l'URL Discord (400) : on télécharge nous-mêmes.
      if (!entree.imageUrls.length || err?.status !== 400) throw err;
      log(`[quiz] URL d'image refusée par l'API, repli en base64 (${err.message})`);
      blocs = [];
      for (const url of entree.imageUrls) {
        try {
          blocs.push(await telechargerImage(url, signal));
        } catch (e) {
          log(`[quiz] image ignorée : ${e.message}`);
        }
      }
      if (!blocs.length && !entree.text?.trim()) throw new Error("aucune image exploitable");
      rapide = await demander({ ...base1, content: contenuUtilisateur(entree, "", blocs) });
    }
    log(`[quiz] passe rapide ${Date.now() - t0}ms — « ${rapide.answer} » (confiance ${rapide.confidence})`);

    if (!rapide.isQuestion || !rapide.answer) return { ...rapide, verified: false };
    if (rapide.confidence >= config.confidenceThreshold) return { ...rapide, verified: false };

    // Passe 2 : confiance faible -> vérification web. On prévient d'abord avec la piste provisoire.
    try {
      onProvisional?.(rapide);
    } catch {}
    const t1 = Date.now();
    try {
      const verifie = await demander({
        model: config.verifyModel,
        system: SYSTEM,
        maxTokens: 1500,
        timeoutMs: config.verifyTimeoutMs,
        signal,
        content: contenuUtilisateur(entree, VERIFY_SUFFIX.replace("{ANSWER}", rapide.answer), blocs),
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3 }],
      });
      log(`[quiz] vérification ${Date.now() - t1}ms — « ${verifie.answer} » (confiance ${verifie.confidence})`);
      if (!verifie.isQuestion || !verifie.answer) return { ...rapide, verified: false };
      // Deux passes indépendantes qui s'accordent : la confiance remonte.
      const confiance = memeReponse(verifie.answer, rapide.answer)
        ? Math.max(verifie.confidence, Math.min(0.95, (rapide.confidence + verifie.confidence) / 2 + 0.25))
        : verifie.confidence;
      return { ...verifie, question: verifie.question || rapide.question, confidence: confiance, verified: true };
    } catch (err) {
      if (signal?.aborted) throw err;
      log(`[quiz] vérification échouée (${err.message}) — on garde la piste rapide`);
      return { ...rapide, verified: false };
    }
  }

  return { resoudre };
}

module.exports = { creerSolver, parseJson, normaliser, memeReponse, SYSTEM };
