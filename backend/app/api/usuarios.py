from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..db import get_db
from ..deps import exigir
from ..schemas import UsuarioAlterar, UsuarioCriar, UsuarioOut
from ..security import gerar_hash

router = APIRouter(prefix="/api/usuarios", tags=["usuários"])
admin = exigir(m.Perfil.SUPERADMIN)


@router.get("", response_model=list[UsuarioOut])
def listar(_: m.Usuario = Depends(admin), db: Session = Depends(get_db)):
    return db.scalars(select(m.Usuario).order_by(m.Usuario.nome)).all()


@router.post("", response_model=UsuarioOut, status_code=201)
def criar(dados: UsuarioCriar, eu: m.Usuario = Depends(admin), db: Session = Depends(get_db)):
    email = dados.email.lower()
    if db.scalar(select(m.Usuario).where(m.Usuario.email == email)):
        raise HTTPException(409, "Já existe um usuário com este e-mail.")
    u = m.Usuario(nome=dados.nome, email=email, perfil=dados.perfil.value, senha_hash=gerar_hash(dados.senha))
    db.add(u)
    db.flush()
    db.add(m.Auditoria(usuario_id=eu.id, acao="usuario_criado", entidade="usuarios", entidade_id=str(u.id),
                       detalhes={"perfil": u.perfil}))
    db.commit()
    return u


@router.patch("/{uid}", response_model=UsuarioOut)
def alterar(uid: int, dados: UsuarioAlterar, eu: m.Usuario = Depends(admin), db: Session = Depends(get_db)):
    u = db.get(m.Usuario, uid)
    if not u:
        raise HTTPException(404, "Usuário não encontrado.")
    if u.id == eu.id and (dados.ativo is False or (dados.perfil and dados.perfil != m.Perfil.SUPERADMIN)):
        raise HTTPException(400, "Você não pode desativar nem rebaixar o próprio usuário.")
    mudou = dados.model_dump(exclude_unset=True, exclude={"senha"})
    for k, v in mudou.items():
        setattr(u, k, v.value if isinstance(v, m.Perfil) else v)
    if dados.senha:
        u.senha_hash = gerar_hash(dados.senha)
        mudou["senha"] = "redefinida"
    db.add(m.Auditoria(usuario_id=eu.id, acao="usuario_alterado", entidade="usuarios", entidade_id=str(u.id),
                       detalhes={k: str(v) for k, v in mudou.items()}))
    db.commit()
    return u
