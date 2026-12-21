from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str | None = None):
    url = url or get_settings().database_url
    kwargs = {"pool_pre_ping": True}
    if url.startswith("sqlite"):
        kwargs = {"connect_args": {"check_same_thread": False}}
    return create_engine(url, **kwargs)


engine = make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


from sqlalchemy import String, event  # noqa: E402


@event.listens_for(Session, "before_flush")
def _cortar_textos(session: Session, *_):
    """Os relatórios de origem às vezes trazem textos maiores que o esperado: corta no tamanho da coluna."""
    for obj in list(session.new) + list(session.dirty):
        tabela = getattr(obj, "__table__", None)
        if tabela is None:
            continue
        for col in tabela.columns:
            if isinstance(col.type, String) and col.type.length:
                v = getattr(obj, col.key, None)
                if isinstance(v, str) and len(v) > col.type.length:
                    setattr(obj, col.key, v[: col.type.length])
