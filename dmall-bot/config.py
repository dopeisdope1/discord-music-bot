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


def load_config(path: Path = ROOT / "config.toml") -> Config:
    with open(path, "rb") as f:
        data = tomllib.load(f)
    config = Config(
        prefix=data.get("prefix", "+"),
        optin_role=data.get("optin_role", "Annonces"),
        allowed_user_ids=frozenset(int(i) for i in data.get("allowed_user_ids", [])),
        workers=max(1, int(data.get("workers", 10))),
        requests_per_second=min(50, max(1, int(data.get("requests_per_second", 45)))),
    )
    if not config.prefix or not config.optin_role:
        raise ValueError("config.toml : 'prefix' et 'optin_role' ne peuvent pas être vides.")
    return config


def load_token() -> str:
    load_dotenv(ROOT / ".env")
    token = os.getenv("DISCORD_TOKEN", "").strip()
    if not token:
        raise SystemExit("DISCORD_TOKEN manquant : copiez .env.example en .env et collez le token.")
    return token
