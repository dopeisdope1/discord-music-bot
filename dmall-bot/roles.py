"""+dmrole : rôle d'organisation donné à tous les humains. Ce n'est PAS un accord pour les MP."""
import asyncio
import logging
from dataclasses import dataclass
from pathlib import Path

import discord
from discord.ext import commands

from config import ROOT, Config, is_authorized

log = logging.getLogger("dmall")

UNKNOWN_MEMBER = 10007  # le membre a quitté le serveur : on continue
MAX_CONSECUTIVE_ERRORS = 5
PROGRESS_EVERY = 5


def auto_role_ids(data_dir: Path) -> set[int]:
    """Rôles que le bot a déjà distribués lui-même : jamais acceptés comme rôle d'accord."""
    path = data_dir / "auto_roles.txt"
    return {int(i) for i in path.read_text().split()} if path.exists() else set()


def remember_auto_role(data_dir: Path, role_id: int):
    if role_id not in auto_role_ids(data_dir):
        data_dir.mkdir(exist_ok=True)
        with open(data_dir / "auto_roles.txt", "a") as f:
            f.write(f"{role_id}\n")


def is_auto_role(role, config: Config, data_dir: Path) -> bool:
    return config.auto_role in (role.id, role.name) or role.id in auto_role_ids(data_dir)


def find_role(guild, wanted):
    if isinstance(wanted, int):
        return guild.get_role(wanted)
    return discord.utils.get(guild.roles, name=wanted)


def refusal(guild, role, config: Config) -> str:
    """Raison de ne pas distribuer ce rôle, ou chaîne vide."""
    if role.id == getattr(find_role(guild, config.optin_role), "id", None):
        return "c'est le rôle d'accord pour les MP : il doit être pris par les membres eux-mêmes."
    if not role.is_assignable():
        return "le bot ne peut pas le donner (placez le rôle du bot au-dessus de lui)."
    if role.permissions.value & ~guild.default_role.permissions.value:
        return "il donne des permissions en plus de @everyone."
    return ""


@dataclass
class RoleReport:
    members: int = 0  # récupérés
    processed: int = 0
    added: int = 0
    already: int = 0
    bots: int = 0
    pending: int = 0  # règles du serveur pas encore acceptées
    errors: int = 0
    stopped: str = ""

    def text(self, title: str) -> str:
        return (
            f"{title}\nMembres récupérés : {self.members} | traités : {self.processed}"
            f"\nRôles attribués : {self.added} | déjà attribués : {self.already}"
            f" | bots : {self.bots} | en attente de vérification : {self.pending}"
            f" | erreurs : {self.errors}"
        )


async def assign_role(members, role, report: RoleReport):
    """Un membre à la fois : la limite Discord est commune au serveur, discord.py l'attend."""
    consecutive = 0
    async for member in members:
        report.members += 1
        if member.bot:
            report.bots += 1
        elif member.get_role(role.id) is not None:
            report.already += 1
        elif member.pending:  # donner un rôle contournerait la vérification du serveur
            report.pending += 1
        else:
            try:
                await member.add_roles(role, reason="+dmrole")
                report.added += 1
                consecutive = 0
            except discord.HTTPException as e:
                report.errors += 1
                log.warning("%s : rôle non attribué (HTTP %s, code %s)", member.id, e.status, e.code)
                if e.code != UNKNOWN_MEMBER:
                    consecutive += 1
                    if e.status in (403, 429):
                        report.stopped = "permission refusée ou limite Discord"
                    elif consecutive >= MAX_CONSECUTIVE_ERRORS:
                        report.stopped = f"{consecutive} erreurs d'affilée"
        report.processed += 1
        if report.stopped:
            return


class AutoRole(commands.Cog):
    def __init__(self, config: Config, data_dir=ROOT / "data"):
        self.config = config
        self.data_dir = data_dir
        self.stop_events: dict[int, asyncio.Event] = {}  # par serveur

    @commands.command(name="dmrole")
    @commands.guild_only()
    async def dmrole(self, ctx: commands.Context, action: str = ""):
        if not is_authorized(ctx.author, self.config):
            return await ctx.reply("⛔ Commande réservée aux administrateurs autorisés.")
        guild = ctx.guild
        if action.lower() == "stop":
            if guild.id not in self.stop_events:
                return await ctx.reply("Aucune attribution en cours.")
            self.stop_events[guild.id].set()
            return await ctx.reply("🛑 Arrêt demandé.")
        if action:
            return await ctx.reply(f"Usage : `{self.config.prefix}dmrole` ou `{self.config.prefix}dmrole stop`")
        if guild.id in self.stop_events:
            return await ctx.reply("Une attribution est déjà en cours.")
        if not guild.me.guild_permissions.manage_roles:
            return await ctx.reply("Il manque au bot la permission « Gérer les rôles ».")

        stop = self.stop_events[guild.id] = asyncio.Event()
        try:
            role = find_role(guild, self.config.auto_role)
            if role is None:
                if isinstance(self.config.auto_role, int):
                    return await ctx.reply("Rôle `auto_role` introuvable (voir config.toml).")
                role = await guild.create_role(
                    name=self.config.auto_role, permissions=discord.Permissions.none(), reason="+dmrole"
                )
            if reason := refusal(guild, role, self.config):
                return await ctx.reply(f"Je ne distribue pas `{role.name}` : {reason}")
            remember_auto_role(self.data_dir, role.id)
            await self.run(ctx, role, stop)
        finally:
            del self.stop_events[guild.id]

    async def run(self, ctx, role, stop: asyncio.Event):
        report = RoleReport()
        title = f"🏷️ Attribution de `{role.name}`. `{self.config.prefix}dmrole stop` pour arrêter."
        status = await ctx.reply(report.text(title))

        async def show():
            while True:
                await asyncio.sleep(PROGRESS_EVERY)
                try:
                    await status.edit(content=report.text(title))
                except discord.HTTPException as e:
                    log.warning("Progression non affichée (code %s)", e.code)

        work = asyncio.create_task(assign_role(ctx.guild.fetch_members(limit=None), role, report))
        stopper = asyncio.create_task(stop.wait())
        progress = asyncio.create_task(show())
        try:
            await asyncio.wait({work, stopper}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in (work, stopper, progress):
                task.cancel()
            result, *_ = await asyncio.gather(work, stopper, progress, return_exceptions=True)
        if stop.is_set():
            report.stopped = "arrêt demandé"
        elif isinstance(result, Exception):
            log.error("Attribution en échec", exc_info=result)
            report.stopped = "erreur, voir la console"
        end = f"Attribution interrompue ({report.stopped})" if report.stopped else "Attribution terminée"
        log.info(report.text(end))
        await ctx.reply(report.text(end))

    async def give_to_newcomer(self, member):
        if not self.config.auto_role_new_members or member.bot or member.pending:
            return
        role = find_role(member.guild, self.config.auto_role)
        if role is None:
            log.warning("Rôle %s absent : lancez +dmrole une fois.", self.config.auto_role)
            return
        if reason := refusal(member.guild, role, self.config):
            log.warning("Rôle %s non donné : %s", role.name, reason)
            return
        remember_auto_role(self.data_dir, role.id)
        try:
            await member.add_roles(role, reason="Nouveau membre")
        except discord.HTTPException as e:
            log.warning("%s : rôle non attribué (code %s)", member.id, e.code)

    @commands.Cog.listener()
    async def on_member_join(self, member):
        await self.give_to_newcomer(member)

    @commands.Cog.listener()
    async def on_member_update(self, before, after):
        if before.pending and not after.pending:  # vient d'accepter les règles
            await self.give_to_newcomer(after)
