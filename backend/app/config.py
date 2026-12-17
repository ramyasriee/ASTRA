from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite+aiosqlite:///./papertrail.db"
    port: int = 8000
    silence_threshold_seconds: int = 15
    silence_check_interval_seconds: int = 3
    simulator_enabled: bool = True
    simulator_speed: float = 1.0
    simulator_tick_seconds: float = 1.5


def get_settings() -> Settings:
    return Settings()
