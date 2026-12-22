import asyncio
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, MagicMock

import discord

from bot import DmAll, DmAllBot
from campaign import Journal, Pacer, Report, run_campaign
from config import Config, load_config
from roles import AutoRole, RoleReport, assign_role, remember_auto_role

ROLE = NS(id=10, name="Annonces", is_default=lambda: False)


def member(i, bot=False, optin=True, error=None):
    channel = NS(send=AsyncMock(side_effect=error))
    return NS(id=i, bot=bot, dm_channel=channel, send=channel.send,
              get_role=lambda r: ROLE if optin and r == ROLE.id else None)


async def stream(members):
    for m in members:
        yield m


def http_error(code, status=403):
    cls = discord.Forbidden if status == 403 else discord.HTTPException
    return cls(NS(status=status, reason="x"), {"code": code, "message": "x"})


def context(members, admin=True, author_id=1, roles=(ROLE,)):
    guild = NS(id=5, roles=list(roles), member_count=len(members),
               fetch_members=lambda limit: stream(members))
    author = NS(id=author_id, guild_permissions=NS(administrator=admin))
    return NS(guild=guild, author=author, reply=AsyncMock())


async def call(cog, ctx, message):
    await DmAll.dmall.callback(cog, ctx, message=message)


def replies(ctx):
    return "\n".join(c.args[0] for c in ctx.reply.await_args_list)


class Tests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.cog = DmAll(Config(optin_role="Annonces"), self.dir)

    async def campaign(self, members, message="x", **options):
        report, journal = Report(), Journal(self.dir, 5, message)
        await run_campaign(stream(members), 10, message, journal, report, asyncio.Event(), **options)
        journal.close()
        return report

    def test_config_file(self):
        config = load_config()
        self.assertEqual((config.prefix, config.optin_role), ("+", "Annonces"))

    async def test_no_duplicate_even_after_relaunch(self):
        a, closed = member(1), member(2, error=http_error(50007))
        await self.campaign([a, a])
        report = await self.campaign([a, closed])
        self.assertEqual((a.send.await_count, report.already, report.failed), (1, 1, 1))
        report = await self.campaign([a, closed])  # un échec certain est retenté
        self.assertEqual(closed.send.await_count, 2)

    async def test_retry_keeps_same_nonce(self):
        m = member(1, error=[OSError(), None])
        report = await self.campaign([m])
        first, second = m.send.await_args_list
        self.assertEqual(first.kwargs["nonce"], second.kwargs["nonce"])
        self.assertEqual((report.sent, report.failed), (1, 0))

    async def test_sends_in_parallel(self):
        running = peak = 0

        async def slow(*args, **kwargs):
            nonlocal running, peak
            running += 1
            peak = max(peak, running)
            await asyncio.sleep(0.02)
            running -= 1

        report = await self.campaign([member(i, error=slow) for i in range(20)], workers=5)
        self.assertEqual((report.sent, peak), (20, 5))

    async def test_send_and_summary(self):
        ok, closed, bot, no = (
            member(1), member(2, error=http_error(50007)), member(3, bot=True), member(4, optin=False)
        )
        ctx = context([ok, closed, bot, no])
        await call(self.cog, ctx, "Bonjour\nà tous")
        self.assertEqual(ok.send.await_args.args[0], "Bonjour\nà tous")
        bot.send.assert_not_awaited()
        no.send.assert_not_awaited()
        self.assertIn("Envoyés : 1 | échoués : 1 (dont MP fermés : 1)", replies(ctx))
        self.assertIn("4 (3 humains, 1 bots)", replies(ctx))
        self.assertIsNone(self.cog.stop_event)

    async def test_refused(self):
        for config, admin in ((Config(optin_role="Annonces"), False), (Config(optin_role="Annonces", allowed_user_ids=frozenset({99})), True)):
            m = member(1)
            ctx = context([m], admin=admin)
            await call(DmAll(config, self.dir), ctx, "salut")
            m.send.assert_not_awaited()
            self.assertIn("⛔", replies(ctx))

    async def test_invalid_input(self):
        everyone = NS(id=5, name="Annonces", is_default=lambda: True)
        for message, roles, expected in (
            ("  ", (ROLE,), "Usage"),
            ("x" * 2001, (ROLE,), "trop long"),
            ("salut", (), "introuvable"),
            ("salut", (everyone,), "invalide"),
            ("stop", (ROLE,), "Aucune campagne"),
        ):
            m = member(1)
            ctx = context([m], roles=roles)
            await call(self.cog, ctx, message)
            self.assertIn(expected, replies(ctx))
            m.send.assert_not_awaited()

    async def test_immediate_stop_and_no_double_launch(self):
        async def hang(*args, **kwargs):
            await asyncio.sleep(60)

        a = member(1, error=hang)
        ctx = context([a])
        task = asyncio.create_task(call(self.cog, ctx, "salut"))
        await asyncio.sleep(0.01)
        other = context([a])
        await call(self.cog, other, "encore")
        self.assertIn("déjà en cours", replies(other))
        await call(self.cog, context([]), "stop")
        await asyncio.wait_for(task, 1)  # sans attendre la requête en cours
        self.assertIn("arrêt demandé", replies(ctx))
        self.assertIn("(non renvoyés) : 1", replies(ctx))

    async def test_stops_on_anti_spam(self):
        for i, error in enumerate((http_error(40003), http_error(20026), http_error(0, status=429))):
            after = member(2)
            report = await self.campaign([member(1, error=error), after], str(i), workers=1)
            after.send.assert_not_awaited()
            self.assertTrue(report.stopped)

    async def test_stops_after_repeated_errors(self):
        members = [member(i, error=http_error(0, status=400)) for i in range(8)]
        report = await self.campaign(members, workers=1)
        self.assertEqual(report.failed, 5)

    async def test_no_consent_role_sends_nothing(self):
        m = member(1)
        ctx = context([m])
        await call(DmAll(Config(), self.dir), ctx, "salut")
        m.send.assert_not_awaited()
        self.assertIn("Aucun rôle d'accord", replies(ctx))

    async def test_three_stages_are_counted(self):
        shown = AsyncMock()
        report = await self.campaign(
            [member(1), member(2, bot=True), member(3, optin=False)], on_progress=shown
        )
        self.assertEqual(
            (report.members, report.bots, report.no_consent, report.recipients, report.sent),
            (3, 1, 1, 1, 1),
        )
        self.assertIn("2) Destinataires : 1", shown.await_args_list[0].args[0])

    async def test_progress_is_reported(self):
        async def slow(*args, **kwargs):
            await asyncio.sleep(0.05)

        shown = AsyncMock()
        await self.campaign([member(1, error=slow)], progress_every=0.01, on_progress=shown)
        self.assertIn("envoyés 0", shown.await_args.args[0])
        self.assertIn("0/1 traités", shown.await_args.args[0])

    async def test_pacer_caps_requests_per_second(self):
        pacer = Pacer(5)
        start = asyncio.get_running_loop().time()
        await asyncio.gather(*(pacer.wait() for _ in range(11)))
        self.assertGreaterEqual(asyncio.get_running_loop().time() - start, 1.9)

    async def test_command_registration(self):
        bot = DmAllBot(Config())
        bot._connection.user = MagicMock()
        await bot.setup_hook()
        self.assertEqual(sorted(c.name for c in bot.commands), ["dmall", "dmrole"])
        self.assertEqual(bot.command_prefix, "+")


def orga_role(permissions=0, assignable=True, i=20, name="DMALL"):
    return NS(id=i, name=name, permissions=discord.Permissions(permissions),
              is_assignable=lambda: assignable)


def human(i, has=False, bot=False, pending=False, error=None):
    return NS(id=i, bot=bot, pending=pending, get_role=lambda r: True if has else None,
              add_roles=AsyncMock(side_effect=error))


class RoleTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.cog = AutoRole(Config(), self.dir)

    def context(self, members, roles=(), manage=True):
        guild = NS(id=5, roles=[ROLE, *roles], default_role=NS(permissions=discord.Permissions(0)),
                   me=NS(guild_permissions=NS(manage_roles=manage)),
                   fetch_members=lambda limit: stream(members),
                   create_role=AsyncMock(return_value=orga_role()))
        author = NS(id=1, guild_permissions=NS(administrator=True))
        return NS(guild=guild, author=author, reply=AsyncMock())

    async def run_command(self, ctx, action=""):
        await AutoRole.dmrole.callback(self.cog, ctx, action)

    async def test_gives_only_to_missing_humans_and_creates_role(self):
        new, has, bot, pending = human(1), human(2, has=True), human(3, bot=True), human(4, pending=True)
        ctx = self.context([new, has, bot, pending])
        await self.run_command(ctx)
        ctx.guild.create_role.assert_awaited_once()
        new.add_roles.assert_awaited_once()
        for m in (has, bot, pending):
            m.add_roles.assert_not_awaited()
        self.assertIn("récupérés : 4 | traités : 4", replies(ctx))
        self.assertIn("Rôles attribués : 1", replies(ctx))

    async def test_refuses_dangerous_or_consent_role(self):
        for role, wanted in ((orga_role(permissions=8), "DMALL"), (orga_role(assignable=False), "DMALL"),
                             (None, ROLE.id)):
            self.cog = AutoRole(Config(optin_role="Annonces", auto_role=wanted), self.dir)
            m = human(1)
            ctx = self.context([m], roles=[role] if role else [])
            ctx.guild.get_role = lambda i: ROLE
            await self.run_command(ctx)
            m.add_roles.assert_not_awaited()
            self.assertIn("Je ne distribue pas", replies(ctx))

    async def test_distributed_role_never_counts_as_consent(self):
        remember_auto_role(self.dir, ROLE.id)
        m = member(1)
        ctx = context([m])
        await call(DmAll(Config(optin_role="Annonces"), self.dir), ctx, "salut")
        m.send.assert_not_awaited()
        self.assertIn("aucun accord", replies(ctx))

    async def test_errors(self):
        for error, expected in ((http_error(50013), (1, True)), (http_error(10007, status=404), (2, False))):
            report = RoleReport()
            await assign_role(stream([human(1, error=error), human(2, error=error)]), orga_role(), report)
            self.assertEqual((report.errors, bool(report.stopped)), expected)

    async def test_stop(self):
        async def hang(*args, **kwargs):
            await asyncio.sleep(60)

        ctx = self.context([human(1, error=hang)])
        task = asyncio.create_task(self.run_command(ctx))
        await asyncio.sleep(0.01)
        await self.run_command(self.context([]), "stop")
        await asyncio.wait_for(task, 1)
        self.assertIn("arrêt demandé", replies(ctx))

    async def test_newcomers_only_when_enabled(self):
        for enabled, count in ((False, 0), (True, 1)):
            cog = AutoRole(Config(auto_role_new_members=enabled), self.dir)
            m = human(1)
            m.guild = self.context([], roles=[orga_role()]).guild
            await cog.on_member_join(m)
            self.assertEqual(m.add_roles.await_count, count)


if __name__ == "__main__":
    unittest.main()
