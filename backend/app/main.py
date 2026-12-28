import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from . import models as m
from .api import auth, centro, dara, fila, importacoes, leitos, programacao, sapc, usuarios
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
    app = FastAPI(title="Gestão HGB", version="0.1.0", lifespan=ciclo if iniciar else None,
                  docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list, allow_credentials=True,
                       allow_methods=["*"], allow_headers=["*"])
    for r in (auth, usuarios, importacoes, fila, centro, leitos, sapc, dara, programacao):
        app.include_router(r.router)

    @app.get("/api/saude")
    def saude():
        return {"ok": True}

    servir_interface(app)
    return app


def servir_interface(app: FastAPI) -> None:
    """Imagem única (Dockerfile da raiz): a API também entrega a interface compilada."""
    pasta = os.environ.get("STATIC_DIR")
    if not pasta or not Path(pasta).is_dir():
        return
    raiz = Path(pasta).resolve()
    cabecalhos = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                  "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow"}

    @app.api_route("/{caminho:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def interface(caminho: str):
        if caminho.startswith("api/"):
            raise HTTPException(404)
        arquivo = (raiz / caminho).resolve()
        if caminho and arquivo.is_file() and arquivo.is_relative_to(raiz):
            # assets/ têm hash no nome; o resto (marca, manifest) sempre revalida para não ficar desatualizado
            cache = ({"Cache-Control": "public, max-age=2592000, immutable"} if caminho.startswith("assets/")
                     else {"Cache-Control": "no-cache"})
            return FileResponse(arquivo, headers={**cabecalhos, **cache})
        return FileResponse(raiz / "index.html", headers={**cabecalhos, "Cache-Control": "no-cache"})


app = criar_app()
