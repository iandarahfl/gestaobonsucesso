from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from . import models as m
from .api import auth, centro, fila, importacoes, leitos, usuarios
from .config import get_settings
from .db import SessionLocal
from .security import gerar_hash


def criar_superadmin_inicial() -> None:
    """Na primeira subida, cria o superadmin definido em ADMIN_EMAIL/ADMIN_PASSWORD."""
    s = get_settings()
    if not (s.admin_email and s.admin_password):
        return
    with SessionLocal() as db:
        if db.scalar(select(m.Usuario).limit(1)):
            return
        db.add(m.Usuario(nome=s.admin_name, email=s.admin_email.lower(), perfil=m.Perfil.SUPERADMIN.value,
                         senha_hash=gerar_hash(s.admin_password)))
        db.commit()


@asynccontextmanager
async def ciclo(app: FastAPI):
    criar_superadmin_inicial()
    yield


def criar_app(iniciar: bool = True) -> FastAPI:
    app = FastAPI(title="Gestão HFB", version="0.1.0", lifespan=ciclo if iniciar else None,
                  docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list, allow_credentials=True,
                       allow_methods=["*"], allow_headers=["*"])
    for r in (auth, usuarios, importacoes, fila, centro, leitos):
        app.include_router(r.router)

    @app.get("/api/saude")
    def saude():
        return {"ok": True}

    return app


app = criar_app()
