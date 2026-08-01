"""Application settings.

Everything has a working default. The app must start with no .env file, no
database, and no API key — the rule engine runs in the browser and needs none
of them.
"""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = REPO_ROOT / "static"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_name: str = "Contract Reader"
    app_version: str = "1.0.0"
    host: str = "0.0.0.0"
    port: int = 8000

    db_path: str = str(REPO_ROOT / "clause_guard.db")

    # Optional language layer — see docs and Section 10 of SPEC.md.
    llm_enabled: bool = False
    llm_provider: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_timeout_s: float = 8.0

    @property
    def llm_active(self) -> bool:
        """The layer is live only when switched on AND fully configured."""
        return bool(self.llm_enabled and self.llm_api_key and self.llm_model)


settings = Settings()
