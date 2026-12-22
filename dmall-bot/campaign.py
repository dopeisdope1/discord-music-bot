"""Moteur : 1) lecture des membres, 2) calcul des destinataires, 3) envoi en parallèle."""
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
    # 1. Récupération
    members: int = 0
    bots: int = 0
    # 2. Destinataires
    recipients: int = 0
    no_consent: int = 0  # humains sans le rôle d'accord
    already: int = 0  # déjà servis lors d'un lancement précédent du même message
    counted: bool = False
    # 3. Envoi
    attempted: int = 0
    sent: int = 0
    failed: int = 0
    dm_closed: int = 0  # compris dans failed
    stopped: str = ""  # raison d'un arrêt anticipé
    started: float = field(default_factory=time.monotonic)  # début de l'envoi

    @property
    def speed(self) -> float:
        return self.sent / max(time.monotonic() - self.started, 0.001)

    def counts(self) -> str:
        return (
            f"1) Membres récupérés : {self.members} ({self.members - self.bots} humains, {self.bots} bots)\n"
            f"2) Destinataires : {self.recipients} (sans le rôle d'accord : {self.no_consent},"
            f" déjà reçu : {self.already})"
        )

    def progress(self, member_count) -> str:
        if not self.counted:
            return f"1) Récupération des membres : {self.members}/{member_count or '?'}"
        return (
            f"{self.counts()}\n3) Envoi : {self.sent + self.failed}/{self.recipients} traités"
            f" | envoyés {self.sent} | échoués {self.failed} | {self.speed:.1f} MP/s"
        )

    def summary(self) -> str:
        head = f"Campagne interrompue ({self.stopped})" if self.stopped else "Campagne terminée"
        if not self.counted:
            return f"{head}\nMembres lus : {self.members}. Aucun MP envoyé."
        text = (
            f"{head}\n{self.counts()}\n3) Envoyés : {self.sent} | échoués : {self.failed}"
            f" (dont MP fermés : {self.dm_closed}) | {self.speed:.1f} MP/s"
        )
        if self.attempted > self.sent + self.failed:
            text += f"\nCoupés en plein envoi (non renvoyés) : {self.attempted - self.sent - self.failed}"
        if self.recipients > self.attempted:
            text += f"\nPas encore traités : {self.recipients - self.attempted}"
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
    invalid: deque[float] = deque()
    errors = 0

    def halt(reason: str):
        report.stopped = report.stopped or reason
        stop.set()

    async def collect() -> list:
        """Lit tous les membres ; ne garde en mémoire que les destinataires."""
        recipients, seen = [], set()
        async for member in members:
            report.members += 1
            if member.bot:
                report.bots += 1
            elif member.get_role(role_id) is None:
                report.no_consent += 1
            elif member.id in journal.done:
                report.already += 1
            elif member.id not in seen:
                seen.add(member.id)
                recipients.append(member)
        report.recipients, report.counted = len(recipients), True
        return recipients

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

    async def work(recipients):
        nonlocal errors
        for member in recipients:  # itérateur partagé entre les envois parallèles
            if stop.is_set():
                return
            report.attempted += 1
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

    async def show(text: str):
        log.info(text)
        if on_progress:
            try:
                await on_progress(text)
            except discord.HTTPException as e:  # l'affichage ne doit pas arrêter la campagne
                log.warning("Progression non affichée (code %s)", e.code)

    async def show_progress():
        while True:
            await asyncio.sleep(progress_every)
            await show(report.progress(member_count))

    async def pipeline():
        recipients = await collect()
        await show(report.progress(member_count))  # comptes affichés avant le premier MP
        report.started = time.monotonic()
        shared = iter(recipients)
        async with asyncio.TaskGroup() as group:
            for _ in range(workers):
                group.create_task(work(shared))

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
