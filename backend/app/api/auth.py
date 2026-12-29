from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..db import get_db
from ..deps import ip, usuario_atual
from ..schemas import Login, Token, TrocarSenha, UsuarioOut
from ..security import conferir_senha, criar_token, gerar_hash
from ..relogio import agora as agora_local

router = APIRouter(prefix="/api/auth", tags=["autenticação"])


@router.post("/login", response_model=Token)
def login(dados: Login, request: Request, db: Session = Depends(get_db)):
    u = db.scalar(select(m.Usuario).where(m.Usuario.email == dados.email.lower()))
    if not u or not u.ativo or not conferir_senha(dados.senha, u.senha_hash):
        db.add(m.Auditoria(acao="login_falhou", detalhes={"email": dados.email.lower()}, ip=ip(request)))
        db.commit()
        raise HTTPException(401, "E-mail ou senha inválidos.")
    u.ultimo_acesso = agora_local()
    db.add(m.Auditoria(usuario_id=u.id, acao="login", ip=ip(request)))
    db.commit()
    return Token(token=criar_token(u.id, u.perfil), usuario=UsuarioOut.model_validate(u))


@router.get("/eu", response_model=UsuarioOut)
def eu(u: m.Usuario = Depends(usuario_atual)):
    return u


@router.post("/senha", status_code=204)
def trocar_senha(dados: TrocarSenha, u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    if not conferir_senha(dados.senha_atual, u.senha_hash):
        raise HTTPException(400, "Senha atual incorreta.")
    u.senha_hash = gerar_hash(dados.senha_nova)
    db.add(m.Auditoria(usuario_id=u.id, acao="troca_senha"))
    db.commit()
