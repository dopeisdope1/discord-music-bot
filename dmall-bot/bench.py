"""Mesure le moteur avec le vrai client HTTP de discord.py contre un FAUX Discord local.

Aucun message réel n'est envoyé. La latence et les limites ci-dessous sont des hypothèses :
Discord ne publie pas de limite pour les MP, les vraies valeurs arrivent dans ses réponses.
    .venv/bin/python bench.py
"""
import asyncio
import json
import logging
import tempfile
import time
from collections import Counter, deque
from pathlib import Path

import discord
from aiohttp import web

from campaign import Journal, Pacer, Report, run_campaign

LATENCY = 0.08  # aller-retour supposé vers Discord
ROLE = 10


class Fake:
    def __init__(self, members: int, open_dm_per_s: int | None = 50):
        self.members, self.open_limit = members, open_dm_per_s
        self.glob, self.opens = deque(), deque()
        self.hits_429 = self.sent = 0
        self.scopes = Counter()

    def limited(self, window: deque, limit: int):
        now = time.monotonic()
        while window and window[0] <= now - 1:
            window.popleft()
        if len(window) >= limit:
            return window[0] + 1 - now
        window.append(now)

    async def handle(self, request: web.Request):
        await asyncio.sleep(LATENCY)
        path, headers = request.path, {}
        if path.endswith("/users/@me") and request.method == "GET":
            return reply(user(1))
        if path.endswith("/applications/@me"):
            return reply({"id": "1", "name": "b", "description": "", "icon": None, "bot_public": True,
                                      "bot_require_code_grant": False, "verify_key": "x",
                                      "owner": user(1), "flags": 0})
        wait = self.limited(self.glob, 50)
        scope = "global"
        if wait is None and path.endswith("/users/@me/channels") and self.open_limit:
            wait, scope = self.limited(self.opens, self.open_limit), "user"
            headers = {"X-RateLimit-Bucket": "open-dm", "X-RateLimit-Limit": str(self.open_limit),
                       "X-RateLimit-Remaining": str(self.open_limit - len(self.opens)),
                       "X-RateLimit-Reset-After": "1"}
        if wait is not None:
            self.hits_429 += 1
            self.scopes[scope] += 1
            return reply({"retry_after": wait, "global": scope == "global"},
                                     status=429, headers=headers | {"Via": "1.1 google"})
        if path.endswith("/members"):
            after = int(request.query.get("after", 0))
            ids = range(max(after, 999) + 1, min(max(after, 999) + 1000, 999 + self.members) + 1)
            data = [{"user": user(i), "roles": [str(ROLE)], "joined_at": None, "flags": 0} for i in ids]
            return reply(data)
        if path.endswith("/users/@me/channels"):
            uid = (await request.json())["recipient_id"]
            return reply({"id": str(uid), "type": 1, "recipients": [user(uid)]}, headers=headers)
        self.sent += 1
        return reply({"id": str(self.sent), "channel_id": request.match_info["p"].split("/")[-2],
                                  "type": 0, "content": "x", "author": user(1), "attachments": [],
                                  "embeds": [], "mentions": [], "mention_roles": [], "pinned": False,
                                  "mention_everyone": False, "tts": False, "timestamp": "2026-01-01T00:00:00+00:00",
                                  "edited_timestamp": None})


def reply(data, status=200, headers=None):
    # discord.py ne lit le JSON que si le Content-Type est exactement celui-ci (sans charset).
    return web.Response(body=json.dumps(data).encode(), status=status,
                        headers={**(headers or {}), "Content-Type": "application/json"})


def user(i):
    return {"id": str(i), "username": f"u{i}", "discriminator": "0", "avatar": None}


async def measure(label, members, *, workers, rate=45, open_dm_per_s=50, latency=0.08):
    global LATENCY
    LATENCY = latency
    fake = Fake(members, open_dm_per_s)
    app = web.Application()
    app.router.add_route("*", "/{p:.*}", fake.handle)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    discord.http.Route.BASE = f"http://127.0.0.1:{runner.addresses[0][1]}/api/v10"
    intents = discord.Intents.default()
    intents.members = True
    client = discord.Client(intents=intents, member_cache_flags=discord.MemberCacheFlags.none(),
                            http_trace=Pacer(rate).trace())
    await client.login("fake")
    guild = discord.Guild(state=client._connection, data={"id": "5", "name": "g", "roles": []})
    guild._add_role(discord.Role(guild=guild, state=client._connection, data={"id": str(ROLE), "name": "Annonces"}))
    report = Report()
    with tempfile.TemporaryDirectory() as tmp:
        journal = Journal(Path(tmp), 5, label)
        start = time.monotonic()
        await run_campaign(guild.fetch_members(limit=None), ROLE, "x", journal, report, asyncio.Event(),
                           workers=workers, progress_every=999)
        elapsed = time.monotonic() - start
        journal.close()
    await client.close()
    await runner.cleanup()
    print(f"{label:<44} {report.sent:>4}/{members:<4} {report.sent / elapsed:6.1f} MP/s  429 reçus: {fake.hits_429} {dict(fake.scopes) or ""}")


async def main():
    logging.disable(logging.CRITICAL)
    for workers in (1, 5, 10, 25):
        await measure(f"{workers} envoi(s) en parallèle", 150, workers=workers)
    await measure("route d'ouverture sans limite annoncée", 150, workers=10, open_dm_per_s=None)
    await measure("10 en parallèle, plafond 50 req/s", 300, workers=10, rate=50)
    await measure("10 en parallèle, sans plafond", 300, workers=10, rate=1000)
    for workers in (5, 10):
        await measure(f"latence 200 ms, {workers} en parallèle", 200, workers=workers, latency=0.2)
    await measure("ouverture de MP limitée à 5/s (hypothèse)", 100, workers=10, open_dm_per_s=5)


if __name__ == "__main__":
    asyncio.run(main())
