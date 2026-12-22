# Bot DMALL

`+dmall <message>` envoie le message en MP aux membres qui ont le rôle d'inscription (au choix, `optin_role` dans `config.toml`).
`+dmall stop` interrompt la campagne. Réservé aux administrateurs.

## Rôle d'organisation (`+dmrole`)

`+dmrole` donne le rôle `auto_role` (`DMALL` par défaut) à tous les humains qui ne l'ont pas ;
relancer ne retraite pas ceux qui l'ont. `+dmrole stop` arrête. Nouveaux membres :
`auto_role_new_members = true`. Le bot a besoin de **Gérer les rôles**, avec son rôle placé
au-dessus. Les membres qui n'ont pas accepté les règles du serveur sont laissés de côté.
Discord limite fortement l'ajout de rôles : sur un grand serveur, cela peut être long.

**Ce rôle n'est pas un accord pour les MP** : le bot refuse de l'utiliser comme `optin_role`
(les rôles distribués sont notés dans `data/auto_roles.txt`).

## Installation (une fois)

1. https://discord.com/developers/applications → *New Application* → *Bot* : copiez le token et
   activez **Server Members Intent** et **Message Content Intent**.
2. Invitez le bot (*OAuth2* → scope `bot`, permissions *Voir les salons*, *Envoyer des messages*,
   *Voir l'historique*).
3. Choisissez le rôle d'inscription : n'importe quel rôle que les membres prennent eux-mêmes
   (*Paramètres du serveur* → *Intégration* / *Salons et rôles*). Mettez son nom ou son ID dans
   `config.toml` (`optin_role`). C'est leur accord ; ils se désinscrivent en retirant le rôle.
4. Lancez (Python 3.11 ou plus) :

```bash
cd dmall-bot
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env    # puis collez le token dans .env
.venv/bin/python bot.py
```

Réglages (préfixe, rôle, administrateurs autorisés, vitesse) : `config.toml`.

## Comportement

- Trois étapes affichées : 1) tous les membres sont récupérés et comptés (pages de 1000),
  2) les destinataires sont calculés (humains ayant le rôle, pas encore servis), 3) envoi.
  Seuls les destinataires sont gardés en mémoire.
- `workers` envois en parallèle, sous le plafond `requests_per_second`. Les limites renvoyées par
  Discord sont respectées automatiquement par discord.py. Pas de pause ajoutée.
- Erreurs passagères (réseau, 5xx) : 3 essais avec le même *nonce*, donc sans doublon.
- Aucun doublon, même en relançant : `data/` retient qui a reçu chaque message. Pour renvoyer le
  même texte à tout le monde, supprimez `data/`.
- Arrêt immédiat avec `+dmall stop` ou Ctrl+C.
- Arrêt automatique si Discord signale du spam (429 non géré, codes 20026 / 40003), après 5 erreurs
  d'affilée, ou avant la limite de requêtes refusées (10 000 en 10 min).
- Progression et vitesse toutes les 5 s dans le salon et la console, puis bilan.

## Mesures (simulation, 80 ms de latence)

| Réglage | MP/s |
|---|---|
| 1 envoi à la fois | 6 |
| 5 en parallèle | 22 |
| 10 ou 25 en parallèle | 21 à 23 (avec quelques 429) |
| Route d'ouverture des MP sans limite annoncée | 12 |
| Ouverture des MP limitée à 5/s | 4,6 |

Le goulot est la route d'ouverture des MP (commune à tous les membres), puis la limite globale
(2 requêtes par nouveau MP). La lecture des membres (1000 par requête) ne freine pas. Avec 200 ms
de latence, il faut 10 envois en parallèle au lieu de 5. Les vrais chiffres dépendront de Discord.

**Risque :** Discord ne publie pas de débit autorisé pour les MP. Un envoi massif à pleine vitesse
peut faire mettre le bot en quarantaine ou bannir, même avec des membres consentants.

Tests : `.venv/bin/python -m unittest -v` — Mesure (faux Discord local) : `.venv/bin/python bench.py`
