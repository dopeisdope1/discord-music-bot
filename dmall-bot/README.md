# Bot DMALL

`+dmall <message>` envoie le message en MP aux membres qui ont le rôle d'inscription (`Annonces`).
`+dmall stop` interrompt la campagne. Réservé aux administrateurs.

## Installation (une fois)

1. https://discord.com/developers/applications → *New Application* → *Bot* : copiez le token et
   activez **Server Members Intent** et **Message Content Intent**.
2. Invitez le bot (*OAuth2* → scope `bot`, permissions *Voir les salons*, *Envoyer des messages*,
   *Voir l'historique*).
3. Sur le serveur, créez le rôle `Annonces` et laissez les membres le prendre eux-mêmes
   (*Paramètres du serveur* → *Intégration* / *Salons et rôles*). C'est leur accord ; ils se
   désinscrivent en retirant le rôle.
4. Lancez (Python 3.11 ou plus) :

```bash
cd dmall-bot
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env    # puis collez le token dans .env
.venv/bin/python bot.py
```

Réglages (préfixe, rôle, administrateurs autorisés, délai) : `config.toml`.

## Comportement

- Un MP à la fois, avec `delay_seconds` de pause ; une seule campagne à la fois.
- Progression et bilan (envoyés, échoués, ignorés) dans la console ; bilan aussi dans le salon.
- La campagne s'arrête d'elle-même si Discord signale du spam (429, codes 20026 / 40003) ou après
  5 erreurs d'affilée. Rien ne contourne les limites de Discord.
- Pas de reprise : relancer la commande renvoie à tout le monde, y compris ceux déjà servis.
- Ctrl+C arrête le bot proprement.

Tests : `.venv/bin/python -m unittest -v`
