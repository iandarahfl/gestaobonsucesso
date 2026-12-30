from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuração lida de variáveis de ambiente (ou do arquivo .env)."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql+psycopg://hgb:hgb@db:5432/hgb"
    secret_key: str = "troque-esta-chave"
    token_minutes: int = 60 * 10
    cors_origins: str = "http://localhost:5173"
    # Superadmin criado na primeira subida, se ainda não houver usuários.
    admin_email: str | None = None
    admin_password: str | None = None
    admin_name: str = "Superadmin"
    max_upload_mb: int = 120
    # Assistente Dara (opcional; padrão em modo determinístico local)
    dara_mode: str = "mock"
    dara_webhook_url: str | None = None
    dara_api_key: str | None = None
    dara_base_url: str = "https://api.openai.com/v1/chat/completions"
    dara_model: str = "gpt-4o-mini"
    dara_timeout_sec: int = 20
    # Chave do coletor automático (programa no computador do hospital que envia os relatórios). Mínimo 32 caracteres.
    coletor_token: str | None = None

    @field_validator("database_url")
    @classmethod
    def _driver_psycopg(cls, v: str) -> str:
        """Aceita a URL como o Easypanel mostra (postgres://...) e usa o driver psycopg 3."""
        v = v.strip()
        for prefixo in ("postgres://", "postgresql://"):
            if v.startswith(prefixo):
                return "postgresql+psycopg://" + v[len(prefixo):]
        return v

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
