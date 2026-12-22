"""Envoi d'une campagne de MP : un membre à la fois, avec pause et arrêt possible."""
import asyncio
import logging
from dataclasses import dataclass

import discord

log = logging.getLogger("dmall")

DM_CLOSED = 50007  # "Cannot send messages to this user"
# Discord signale un comportement de spam ou un bot bloqué : on arrête tout, on n'insiste pas.
ANTI_SPAM_CODES = {20026, 40003}
MAX_CONSECUTIVE_ERRORS = 5


@dataclass
class Report:
    total: int = 0
    sent: int = 0
    failed: int = 0
    ignored: int = 0
    dm_closed: int = 0  # compris dans failed
    stopped: str = ""  # raison d'un arrêt anticipé

    def summary(self) -> str:
        head = f"Campagne interrompue ({self.stopped})" if self.stopped else "Campagne terminée"
        rest = self.total - self.sent - self.failed
        text = (
            f"{head}\nEnvoyés : {self.sent}\nÉchoués : {self.failed}"
            f" (dont MP fermés : {self.dm_closed})\nIgnorés (bots ou sans le rôle) : {self.ignored}"
        )
        return text + (f"\nNon traités : {rest}" if rest else "")


def select_recipients(members, role_id: int):
    """Retourne (destinataires sans doublon, nombre de membres ignorés)."""
    unique = {m.id: m for m in members}
    recipients = [
        m for m in unique.values() if not m.bot and any(r.id == role_id for r in m.roles)
    ]
    return recipients, len(unique) - len(recipients)


async def run_campaign(recipients, message: str, delay: float, stop: asyncio.Event, report: Report):
    report.total = len(recipients)
    errors = 0
    for index, member in enumerate(recipients, 1):
        if stop.is_set():
            report.stopped = "arrêt demandé"
            return
        try:
            await member.send(message, allowed_mentions=discord.AllowedMentions.none())
            report.sent += 1
            errors = 0
            status = "envoyé"
        except discord.HTTPException as e:  # Forbidden et NotFound en font partie
            report.failed += 1
            if e.code == DM_CLOSED:
                report.dm_closed += 1
                errors = 0
                status = "MP fermés"
            else:
                errors += 1
                status = f"échec (HTTP {e.status}, code {e.code})"
            if e.code in ANTI_SPAM_CODES or e.status == 429:
                report.stopped = "protection anti-spam de Discord"
            elif errors >= MAX_CONSECUTIVE_ERRORS:
                report.stopped = f"{errors} erreurs d'affilée"
        except (OSError, asyncio.TimeoutError) as e:
            report.failed += 1
            errors += 1
            status = f"erreur réseau ({type(e).__name__})"
            if errors >= MAX_CONSECUTIVE_ERRORS:
                report.stopped = f"{errors} erreurs d'affilée"
        log.info("[%d/%d] %s : %s", index, report.total, member, status)
        if report.stopped:
            return
        if index < report.total:
            try:  # la pause s'interrompt dès qu'un arrêt est demandé
                await asyncio.wait_for(stop.wait(), delay)
            except asyncio.TimeoutError:
                pass
