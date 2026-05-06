from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    db_host: str = "localhost"
    db_port: int = 5432
    db_name: str = "postgres"
    db_user: str = "postgres"
    db_password: str = ""
    db_pool_min_size: int = 1
    db_pool_max_size: int = 10
    
    bolna_api_key: str = ""
    bolna_agent_id: str = ""
    bolna_base_url: str = ""
    bolna_from_number: str = ""
    bolna_verified_numbers: str = "+916289715257,+919163730056"
    
    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
    
    @property
    def database_url(self) -> str:
        if self.db_password:
            return (
                f"postgresql://{self.db_user}:{self.db_password}@"
                f"{self.db_host}:{self.db_port}/{self.db_name}"
            )
        else:
            return (
                f"postgresql://{self.db_user}@"
                f"{self.db_host}:{self.db_port}/{self.db_name}"
            )

settings = Settings()
