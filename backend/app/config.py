from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite+aiosqlite:///./papertrail.db"
    host: str = "127.0.0.1"
    port: int = 8000
    simulator_base_url: str | None = None
    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:4173,http://127.0.0.1:4173"
    )
    silence_threshold_seconds: int = 15
    silence_check_interval_seconds: int = 3
    simulator_enabled: bool = True
    simulator_speed: float = 1.0
    simulator_tick_seconds: float = 1.5
    live_default_speed_kmh: float = 20.0
    routing_provider: str = "osrm"
    osrm_base_url: str = "https://router.project-osrm.org"
    valhalla_base_url: str = "https://valhalla1.openstreetmap.de"
    routing_timeout_seconds: float = 3.0
    routing_min_interval_seconds: float = 1.0
    routing_wait_seconds: float = 4.0
    inventory_hours_per_tick: float = 0.25
    forecast_horizon_hours: int = 48
    autopilot_enabled: bool = False
    autopilot_max_cost: float = 15000.0
    autopilot_min_probability: float = 0.70
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str | None = None
    openai_model: str = "gpt-4o-mini"

    @property
    def resolved_simulator_base_url(self) -> str:
        if self.simulator_base_url:
            return self.simulator_base_url.rstrip("/")
        return f"http://127.0.0.1:{self.port}"

    @property
    def parsed_cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


def get_settings() -> Settings:
    return Settings()
