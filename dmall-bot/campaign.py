"""Moteur d'envoi : lecture des membres en flux, file bornée, plusieurs envois en parallèle."""
import asyncio
import hashlib
import logging
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import aiohttp
import discord

log = logging.getLogger("dmall")

DM_CLOSED = 50007  # "Cannot send messages to this user"
# Discord signale un comportement de spam : on arrête tout, on n'insiste pas.
ANTI_SPAM_CODES = {20026, 40003}
MAX_CONSECUTIVE_ERRORS = 5
# Discord bannit temporairement après 10 000 réponses 401/403/429 en 10 min : on s'arrête avant.
MAX_INVALID, INVALID_WINDOW = 9000, 600
ATTEMPTS = 3  # pour les erreurs passagères ; sans doublon grâce au nonce
TRANSIENT = (discord.DiscordServerError, aiohttp.ClientError, OSError, asyncio.TimeoutError)


@dataclass
class Report:
    scanned: int = 0
    queued: int = 0
    sent: int = 0
    failed: int = 0
    ignored: int = 0
    already: int = 0  # déjà servis lors d'un lancement précédent du même message
    dm_closed: int = 0  # compris dans failed
    stopped: str = ""  # raison d'un arrêt anticipé
    started: float = field(default_factory=time.monotonic)

    @property
    def speed(self) -> float:
        return self.sent / max(time.monotonic() - self.started, 0.001)

    def progress(self, member_count) -> str:
        return (
            f"Membres lus {self.scanned}/{member_count or '?'} | envoyés {self.sent}"
            f" | échoués {self.failed} | {self.speed:.1f} MP/s"
        )

    def summary(self) -> str:
        head = f"Campagne interrompue ({self.stopped})" if self.stopped else "Campagne terminée"
        rest = self.queued - self.sent - self.failed
        text = (
            f"{head}\nEnvoyés : {self.sent}\nÉchoués : {self.failed}"
            f" (dont MP fermés : {self.dm_closed})\nIgnorés (bots ou sans le rôle) : {self.ignored}"
            f"\nVitesse moyenne : {self.speed:.1f} MP/s"
        )
        if self.already:
            text += f"\nDéjà reçu auparavant : {self.already}"
        if rest:
            text += f"\nEn cours au moment de l'arrêt (non renvoyés) : {rest}"
        return text


class Journal:
    """Qui a déjà reçu ce message : écrit AVANT l'envoi, donc jamais de doublon après un crash."""

    def __init__(self, folder: Path, guild_id: int, message: str):
        folder.mkdir(exist_ok=True)
        self.key = hashlib.sha256(f"{guild_id}\n{message}".encode()).hexdigest()[:16]
        path = folder / f"{self.key}.log"
        self.done: set[int] = set()
        if path.exists():
            for line in path.read_text().split():
                if line.startswith("-"):
                    self.done.discard(int(line[1:]))
                else:
                    self.done.add(int(line))
        self.file = open(path, "a", buffering=1)

    def claim(self, user_id: int):
        self.done.add(user_id)
        self.file.write(f"{user_id}\n")

    def release(self, user_id: int):
        """Échec certain (rien n'est parti) : un prochain lancement pourra réessayer."""
        self.file.write(f"-{user_id}\n")

    def nonce(self, user_id: int) -> str:
        return hashlib.sha256(f"{self.key}:{user_id}".encode()).hexdigest()[:25]

    def close(self):
        self.file.close()


class Pacer:
    """Pas plus de `rate` requêtes par fenêtre glissante d'une seconde (limite globale Discord).

    Branché sur la session HTTP : compte chaque requête au moment où elle part vraiment,
    y compris les nouvelles tentatives de discord.py.
    """

    def __init__(self, rate: int):
        self.times: deque[float] = deque(maxlen=rate)
        self.lock = asyncio.Lock()

    async def wait(self):
        async with self.lock:
            if len(self.times) == self.times.maxlen:
                await asyncio.sleep(max(0.0, self.times[0] + 1 - time.monotonic()))
            self.times.append(time.monotonic())

    def trace(self) -> aiohttp.TraceConfig:
        trace = aiohttp.TraceConfig()

        async def on_request_start(session, context, params):
            await self.wait()

        trace.on_request_start.append(on_request_start)
        return trace


async def run_campaign(
    members, role_id: int, message: str, journal: Journal, report: Report, stop: asyncio.Event,
    *, workers: int = 10, member_count=None, progress_every: float = 5, on_progress=None,
):
    queue: asyncio.Queue = asyncio.Queue(maxsize=workers * 4)  # mémoire bornée
    invalid: deque[float] = deque()
    errors = 0

    def halt(reason: str):
        report.stopped = report.stopped or reason
        stop.set()

    async def produce():
        async for member in members:
            report.scanned += 1
            if member.bot or member.get_role(role_id) is None:
                report.ignored += 1
            elif member.id in journal.done:
                report.already += 1
            else:
                journal.done.add(member.id)
                await queue.put(member)
        for _ in range(workers):
            await queue.put(None)

    async def deliver(member):
        for attempt in range(1, ATTEMPTS + 1):
            try:
                channel = member.dm_channel or await member.create_dm()
                return await channel.send(
                    message,
                    nonce=journal.nonce(member.id),
                    allowed_mentions=discord.AllowedMentions.none(),
                )
            except TRANSIENT:
                if attempt == ATTEMPTS:
                    raise
                await asyncio.sleep(attempt)

    async def work():
        nonlocal errors
        while (member := await queue.get()) is not None and not stop.is_set():
            report.queued += 1
            journal.claim(member.id)
            try:
                await deliver(member)
                report.sent += 1
                errors = 0
            except discord.HTTPException as e:  # Forbidden, NotFound et 5xx en font partie
                report.failed += 1
                if e.status < 500:  # après un 5xx on ignore si le message est parti
                    journal.release(member.id)
                if e.status in (401, 403, 429):
                    now = time.monotonic()
                    invalid.append(now)
                    while invalid[0] < now - INVALID_WINDOW:
                        invalid.popleft()
                if e.code == DM_CLOSED:
                    report.dm_closed += 1
                    errors = 0
                else:
                    errors += 1
                    log.warning("%s : échec (HTTP %s, code %s)", member.id, e.status, e.code)
                if e.code in ANTI_SPAM_CODES or e.status == 429:
                    halt("protection anti-spam de Discord")
                elif len(invalid) >= MAX_INVALID:
                    halt("trop de requêtes refusées, risque de bannissement")
                elif errors >= MAX_CONSECUTIVE_ERRORS:
                    halt(f"{errors} erreurs d'affilée")
            except (aiohttp.ClientError, OSError, asyncio.TimeoutError) as e:
                report.failed += 1
                errors += 1
                log.warning("%s : erreur réseau (%s)", member.id, type(e).__name__)
                if errors >= MAX_CONSECUTIVE_ERRORS:
                    halt(f"{errors} erreurs d'affilée")

    async def show_progress():
        while True:
            await asyncio.sleep(progress_every)
            text = report.progress(member_count)
            log.info(text)
            if on_progress:
                try:
                    await on_progress(text)
                except discord.HTTPException as e:  # l'affichage ne doit pas arrêter la campagne
                    log.warning("Progression non affichée (code %s)", e.code)

    async def pipeline():
        async with asyncio.TaskGroup() as group:
            group.create_task(produce())
            for _ in range(workers):
                group.create_task(work())

    report.started = time.monotonic()
    main = asyncio.create_task(pipeline())
    stopper = asyncio.create_task(stop.wait())
    progress = asyncio.create_task(show_progress())
    try:
        await asyncio.wait({main, stopper}, return_when=asyncio.FIRST_COMPLETED)
    finally:
        # Arrêt immédiat : on annule aussi les requêtes et attentes de rate limit en cours.
        for task in (main, stopper, progress):
            task.cancel()
        results = await asyncio.gather(main, stopper, progress, return_exceptions=True)
        if stop.is_set():
            report.stopped = report.stopped or "arrêt demandé"
    if isinstance(results[0], Exception):  # ex. lecture des membres impossible
        log.error("Campagne en échec", exc_info=results[0])
        report.stopped = report.stopped or "erreur, voir la console"
