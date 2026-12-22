"""Bot DMALL : +dmall <message>  (+dmall stop pour interrompre)."""
import asyncio
import logging
import signal

import discord
from discord.ext import commands

from campaign import Journal, Pacer, Report, log, run_campaign
from config import ROOT, Config, load_config, load_token


def is_authorized(author, config: Config) -> bool:
    perms = getattr(author, "guild_permissions", None)
    if perms is None or not perms.administrator:
        return False
    return not config.allowed_user_ids or author.id in config.allowed_user_ids


def find_role(guild, wanted):
    if isinstance(wanted, int):
        return guild.get_role(wanted)
    return discord.utils.get(guild.roles, name=wanted)


class DmAll(commands.Cog):
    def __init__(self, config: Config, journal_dir=ROOT / "data"):
        self.config = config
        self.journal_dir = journal_dir
        self.stop_event: asyncio.Event | None = None  # non nul = campagne en cours
        self.guild_id = 0

    @commands.command(name="dmall")
    @commands.guild_only()
    async def dmall(self, ctx: commands.Context, *, message: str = ""):
        # Vérifié à chaque lancement et à chaque arrêt.
        if not is_authorized(ctx.author, self.config):
            log.warning("Refusé : %s (%s)", ctx.author, ctx.author.id)
            return await ctx.reply("⛔ Commande réservée aux administrateurs autorisés.")

        message = message.strip()
        if not message:
            return await ctx.reply(f"Usage : `{self.config.prefix}dmall <message>`")

        if message.lower() == "stop":
            if self.stop_event is None or self.guild_id != ctx.guild.id:
                return await ctx.reply("Aucune campagne en cours.")
            self.stop_event.set()
            return await ctx.reply("🛑 Arrêt demandé.")

        if self.stop_event is not None:
            return await ctx.reply("Une campagne est déjà en cours.")
        if len(message) > 2000:
            return await ctx.reply("Message trop long (2000 caractères maximum).")
        role = find_role(ctx.guild, self.config.optin_role)
        if role is None or role.is_default():
            return await ctx.reply(
                f"Rôle d'inscription `{self.config.optin_role}` introuvable ou invalide "
                "(voir config.toml)."
            )

        # Réservé avant tout await long : deux commandes rapprochées ne partent pas en double.
        stop = self.stop_event = asyncio.Event()
        self.guild_id = ctx.guild.id
        report = Report()
        journal = None
        try:
            journal = Journal(self.journal_dir, ctx.guild.id, message)
            log.info("Campagne lancée par %s", ctx.author)
            header = f"📨 Envoi en cours. `{self.config.prefix}dmall stop` pour arrêter."
            status = await ctx.reply(header)
            await run_campaign(
                ctx.guild.fetch_members(limit=None), role.id, message, journal, report, stop,
                workers=self.config.workers,
                member_count=ctx.guild.member_count,
                on_progress=lambda text: status.edit(content=f"{header}\n{text}"),
            )
        except asyncio.CancelledError:  # Ctrl+C / arrêt du bot
            report.stopped = "arrêt du bot"
            log.info(report.summary())
            raise
        finally:
            self.stop_event = None
            if journal:
                journal.close()
        log.info(report.summary())
        await ctx.reply(report.summary())


class DmAllBot(commands.Bot):
    def __init__(self, config: Config):
        intents = discord.Intents.default()
        intents.members = True
        intents.message_content = True
        super().__init__(
            command_prefix=config.prefix,
            intents=intents,
            help_command=None,
            # Aucun cache de membres ni de messages : ils sont lus en flux pendant la campagne.
            chunk_guilds_at_startup=False,
            member_cache_flags=discord.MemberCacheFlags.none(),
            max_messages=None,
            http_trace=Pacer(config.requests_per_second).trace(),
        )
        self.config = config

    async def setup_hook(self):
        await self.add_cog(DmAll(self.config))

    async def on_ready(self):
        log.info("Connecté : %s", self.user)

    async def on_command_error(self, ctx, error):
        if isinstance(error, (commands.CommandNotFound, commands.NoPrivateMessage)):
            return
        log.error("Erreur sur %s", ctx.command, exc_info=error)
        try:
            await ctx.reply("❌ Une erreur est survenue (détails dans la console).")
        except discord.HTTPException:
            pass


def main():
    discord.utils.setup_logging()
    bot = DmAllBot(load_config())
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # arrêt propre aussi sur SIGTERM
    try:
        bot.run(load_token(), log_handler=None)
    except discord.LoginFailure:
        raise SystemExit("Token refusé par Discord : vérifiez DISCORD_TOKEN dans .env.")
    except discord.PrivilegedIntentsRequired:
        raise SystemExit("Activez 'Server Members Intent' et 'Message Content Intent' sur le portail.")


if __name__ == "__main__":
    main()
