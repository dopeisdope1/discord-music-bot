# Notes pour Claude (à lire en début de session)

## Déploiement : déjà automatique, ne pas le redemander

- La production tourne sur un **VPS DigitalOcean** sous **pm2**. Elle se met à jour toute seule : le VPS vérifie la branche `main` toutes les minutes, récupère le code, redémarre le bot (`artifacts/api-server/scripts/autodeploy.sh`, détails dans `.agents/memory/digitalocean-continuous-deployment.md`).
- Ça vaut pour **tous les bots** de ce dépôt : rien à redéployer à la main.
- **Replit n'est pas utilisé pour la production** : ne jamais proposer « Pull sur Replit », « republier » ni « redémarrer sur Replit ».
- Ne pas demander à l'utilisateur où le bot est hébergé ni comment le mettre à jour : c'est ici, c'est automatique.

## Workflow attendu

1. Faire la modification et lancer les tests concernés (`pnpm install` d'abord si `node_modules` est absent).
2. Commit et push sur la branche de la session.
3. PR vers `main`, puis fusion : c'est la fusion dans `main` qui déclenche la mise en ligne (environ 1 minute).
4. Dire simplement que le changement sera en ligne d'ici ~1 minute. Si l'utilisateur dit qu'il ne voit pas le changement, vérifier le déploiement VPS (`pm2 ls`, `/var/log/autodeploy-bot.log`) plutôt que de redemander la config.

## Repères

- Le préfixe de gestion est réglable : en production c'est `,` (défaut dans le code : `&`). Le panel s'ouvre avec `,panel`.
- Attention : le bot **pfp** (pfp#4513, préfixe `,`) n'est PAS dans ce dépôt : il est dans le dépôt `dopeisdope1/discord-bots` (dossier `bots/pfp`), qui se met à jour autrement (voir son `CLAUDE.md`). Ce dépôt-ci est le bot de gestion (préfixe `&`).
- Piste connue si un déploiement ne prend pas : `autodeploy.sh` redémarre l'app pm2 `discord-bot` par défaut, alors que la note de déploiement parle de `discord-music-bot`. Un nom qui ne correspond pas fait échouer `pm2 restart` après le `git reset`, et le script ne réessaie plus.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
