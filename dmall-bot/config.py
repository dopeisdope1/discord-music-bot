import os
import tomllib
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).parent


@dataclass(frozen=True)
class Config:
    prefix: str = "+"
    optin_role: str | int = "Annonces"
    allowed_user_ids: frozenset[int] = frozenset()
    workers: int = 10
    requests_per_second: int = 45
    auto_role: str | int = "DMALL"  # organisation seulement, jamais un accord pour les MP
    auto_role_new_members: bool = False


def is_authorized(author, config: Config) -> bool:
    perms = getattr(author, "guild_permissions", None)
    if perms is None or not perms.administrator:
        return False
    return not config.allowed_user_ids or author.id in config.allowed_user_ids


def load_config(path: Path = ROOT / "config.toml") -> Config:
    with open(path, "rb") as f:
        data = tomllib.load(f)
    config = Config(
        prefix=data.get("prefix", "+"),
        optin_role=data.get("optin_role", "Annonces"),
        allowed_user_ids=frozenset(int(i) for i in data.get("allowed_user_ids", [])),
        workers=max(1, int(data.get("workers", 10))),
        requests_per_second=min(50, max(1, int(data.get("requests_per_second", 45)))),
        auto_role=data.get("auto_role", "DMALL"),
        auto_role_new_members=bool(data.get("auto_role_new_members", False)),
    )
    if config.auto_role == config.optin_role:
        raise ValueError("config.toml : 'auto_role' et 'optin_role' doivent être différents.")
    if not config.prefix or not config.optin_role or not config.auto_role:
        raise ValueError("config.toml : 'prefix', 'optin_role' et 'auto_role' ne peuvent pas être vides.")
    return config


def load_token() -> str:
    load_dotenv(ROOT / ".env")
    token = os.getenv("DISCORD_TOKEN", "").strip()
    if not token:
        raise SystemExit("DISCORD_TOKEN manquant : copiez .env.example en .env et collez le token.")
    return token
