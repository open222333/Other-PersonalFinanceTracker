"""設定：一律由環境變數（或 backend/.env）讀取；機密不可寫進程式或提交到 repo（CLAUDE.md §10）。"""

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # 例如 postgresql+psycopg://pft:密碼@db:5432/pft
    database_url: str = Field(..., alias="DATABASE_URL")
    # 未設定或太短時拒絕啟動（openssl rand -hex 32）
    jwt_secret: str = Field(..., alias="JWT_SECRET", min_length=32)
    jwt_expire_minutes: int = Field(60 * 24 * 7, alias="JWT_EXPIRE_MINUTES", ge=5)
    # 預設關閉公開註冊，由 admin 建立帳號（CLAUDE.md §11-8）
    allow_registration: bool = Field(False, alias="ALLOW_REGISTRATION")
    # 登入失敗次數限制：同一帳號 + IP 在 window 秒內失敗 max 次後暫時拒絕
    login_max_failures: int = Field(5, alias="LOGIN_MAX_FAILURES", ge=1)
    login_failure_window_seconds: int = Field(15 * 60, alias="LOGIN_FAILURE_WINDOW_SECONDS", ge=1)

    @field_validator("jwt_secret")
    @classmethod
    def _not_placeholder(cls, v: str) -> str:
        if v.lower().startswith(("change", "changeme", "your-")):
            raise ValueError("JWT_SECRET 仍是範例值，請以 openssl rand -hex 32 產生")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
