from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    PLAID_CLIENT_ID: str = ""
    PLAID_SANDBOX_SECRET: str = ""
    PLAID_PRODUCTION_SECRET: str = ""
    PLAID_ENV: str = "sandbox"
    DATABASE_URL: str = "sqlite:///./mabajeco.db"
    ANTHROPIC_API_KEY: str = ""
    FINNHUB_API_KEY: str = ""
    HOMEWICK_DATABASE_URL: str = ""

    model_config = {"env_file": ".env"}


settings = Settings()
