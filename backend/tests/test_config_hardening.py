

def test_host_database_urls_are_pinned_to_psycopg2():
    """Render/Heroku give postgres:// or postgresql://; SQLAlchemy 2.1 would load the (uninstalled) psycopg3 driver."""
    from app.core.config import Settings

    for raw in ("postgres://u:p@h:5432/db", "postgresql://u:p@h:5432/db"):
        assert Settings(database_url=raw).database_url == "postgresql+psycopg2://u:p@h:5432/db"
    assert Settings(database_url="postgresql+psycopg2://u@h/db").database_url == "postgresql+psycopg2://u@h/db"
