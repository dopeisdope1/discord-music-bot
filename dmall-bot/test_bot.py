import asyncio
import unittest
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, MagicMock

import discord

from bot import DmAll, DmAllBot
from campaign import Report, run_campaign, select_recipients
from config import Config, load_config

ROLE = NS(id=10, name="Annonces", is_default=lambda: False)


def member(i, bot=False, optin=True, error=None):
    return NS(id=i, bot=bot, roles=[ROLE] if optin else [], send=AsyncMock(side_effect=error))


def http_error(code, status=403):
    cls = discord.Forbidden if status == 403 else discord.HTTPException
    return cls(NS(status=status, reason="x"), {"code": code, "message": "x"})


def context(members, admin=True, author_id=1, roles=(ROLE,)):
    guild = NS(id=5, roles=list(roles), members=members, chunked=True)
    author = NS(id=author_id, guild_permissions=NS(administrator=admin))
    return NS(guild=guild, author=author, reply=AsyncMock())


async def call(cog, ctx, message):
    await DmAll.dmall.callback(cog, ctx, message=message)


def replies(ctx):
    return "\n".join(c.args[0] for c in ctx.reply.await_args_list)


class Tests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.cog = DmAll(Config(delay_seconds=0))

    def test_config_file(self):
        config = load_config()
        self.assertEqual((config.prefix, config.optin_role), ("+", "Annonces"))

    def test_selection(self):
        a = member(1)
        got, ignored = select_recipients([a, a, member(2, bot=True), member(3, optin=False)], 10)
        self.assertEqual((got, ignored), ([a], 2))

    async def test_send_and_summary(self):
        ok, closed, bot, no = (
            member(1), member(2, error=http_error(50007)), member(3, bot=True), member(4, optin=False)
        )
        ctx = context([ok, closed, bot, no])
        await call(self.cog, ctx, "Bonjour\nà tous")
        self.assertEqual(ok.send.await_args.args[0], "Bonjour\nà tous")
        bot.send.assert_not_awaited()
        no.send.assert_not_awaited()
        self.assertIn("Envoyés : 1\nÉchoués : 1 (dont MP fermés : 1)", replies(ctx))
        self.assertIn("Ignorés (bots ou sans le rôle) : 2", replies(ctx))
        self.assertIsNone(self.cog.stop_event)

    async def test_refused(self):
        for config, admin in ((Config(), False), (Config(allowed_user_ids=frozenset({99})), True)):
            m = member(1)
            ctx = context([m], admin=admin)
            await call(DmAll(config), ctx, "salut")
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

    async def test_stop_and_no_double_launch(self):
        cog = DmAll(Config(delay_seconds=60))
        a, b = member(1), member(2)
        ctx = context([a, b])
        task = asyncio.create_task(call(cog, ctx, "salut"))
        await asyncio.sleep(0.01)
        other = context([a, b])
        await call(cog, other, "encore")
        self.assertIn("déjà en cours", replies(other))
        await call(cog, context([]), "stop")
        await asyncio.wait_for(task, 1)
        b.send.assert_not_awaited()
        self.assertEqual(a.send.await_count, 1)
        self.assertIn("Non traités : 1", replies(ctx))

    async def test_stops_on_anti_spam(self):
        for error in (http_error(40003), http_error(20026), http_error(0, status=429)):
            after = member(2)
            report = Report()
            await run_campaign([member(1, error=error), after], "x", 0, asyncio.Event(), report)
            after.send.assert_not_awaited()
            self.assertTrue(report.stopped)

    async def test_stops_after_repeated_errors(self):
        members = [member(i, error=http_error(0, status=500)) for i in range(8)]
        report = Report()
        await run_campaign(members, "x", 0, asyncio.Event(), report)
        self.assertEqual(report.failed, 5)

    async def test_command_registration(self):
        bot = DmAllBot(Config())
        bot._connection.user = MagicMock()
        await bot.setup_hook()
        self.assertEqual([c.name for c in bot.commands], ["dmall"])
        self.assertEqual(bot.command_prefix, "+")


if __name__ == "__main__":
    unittest.main()
