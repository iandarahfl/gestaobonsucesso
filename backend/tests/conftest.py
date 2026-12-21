import os

os.environ.setdefault("DATABASE_URL", "sqlite://")
os.environ.setdefault("SECRET_KEY", "chave-de-teste-com-mais-de-32-caracteres")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402

from app import models as m  # noqa: E402
from app.db import Base, get_db  # noqa: E402
from app.main import criar_app  # noqa: E402
from app.security import gerar_hash  # noqa: E402


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    S = sessionmaker(bind=engine, expire_on_commit=False)
    with S() as s:
        yield s


@pytest.fixture
def cliente(db):
    app = criar_app(iniciar=False)
    app.dependency_overrides[get_db] = lambda: db
    for email, perfil in [("admin@exemplo.com", "superadmin"), ("dir@exemplo.com", "direcao"),
                          ("nir@exemplo.com", "chefia_nir")]:
        db.add(m.Usuario(nome=email.split("@")[0].title() + " Teste", email=email, perfil=perfil,
                         senha_hash=gerar_hash("senha-segura")))
    db.commit()
    return TestClient(app)


def entrar(cliente, email="admin@exemplo.com"):
    t = cliente.post("/api/auth/login", json={"email": email, "senha": "senha-segura"}).json()["token"]
    return {"Authorization": f"Bearer {t}"}
