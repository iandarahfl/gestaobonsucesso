from collections.abc import Callable

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWTError
from sqlalchemy.orm import Session

from . import models as m
from .db import get_db
from .security import ler_token

bearer = HTTPBearer(auto_error=False)


def usuario_atual(
    cred: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)
) -> m.Usuario:
    if cred is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Não autenticado.")
    try:
        dados = ler_token(cred.credentials)
    except PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sessão expirada. Entre novamente.")
    u = db.get(m.Usuario, int(dados["sub"]))
    if not u or not u.ativo:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Usuário inativo.")
    return u


def exigir(*perfis: m.Perfil) -> Callable[..., m.Usuario]:
    permitidos = {p.value for p in perfis}

    def _dep(u: m.Usuario = Depends(usuario_atual)) -> m.Usuario:
        if u.perfil not in permitidos:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Seu perfil não tem acesso a esta ação.")
        return u

    return _dep


def ve_identificacao(u: m.Usuario) -> bool:
    """A Direção acompanha indicadores; nomes e documentos de pacientes ficam ocultos (LGPD)."""
    return u.perfil != m.Perfil.DIRECAO.value


def mascarar_nome(nome: str | None) -> str | None:
    if not nome:
        return nome
    partes = nome.split()
    return " ".join(p[0] + "." for p in partes)


def ip(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else None)
