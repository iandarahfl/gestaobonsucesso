from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from .models import Perfil


class Login(BaseModel):
    email: str = Field(max_length=200)
    senha: str


class UsuarioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    nome: str
    email: str
    perfil: Perfil
    ativo: bool
    ultimo_acesso: datetime | None = None


class Token(BaseModel):
    token: str
    usuario: UsuarioOut


class UsuarioCriar(BaseModel):
    nome: str = Field(min_length=2, max_length=160)
    email: EmailStr
    perfil: Perfil
    senha: str = Field(min_length=8)


class UsuarioAlterar(BaseModel):
    nome: str | None = Field(default=None, min_length=2, max_length=160)
    perfil: Perfil | None = None
    ativo: bool | None = None
    senha: str | None = Field(default=None, min_length=8)


class TrocarSenha(BaseModel):
    senha_atual: str
    senha_nova: str = Field(min_length=8)


class ImportacaoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    tipo: str
    arquivo_nome: str
    status: str
    iniciado_em: datetime
    concluido_em: datetime | None
    referencia: datetime | None
    periodo_inicio: date | None
    periodo_fim: date | None
    linhas_lidas: int
    inseridas: int
    atualizadas: int
    removidas: int
    ignoradas: int
    mensagem: str | None
    usuario_nome: str | None = None


class ObservacaoCriar(BaseModel):
    texto: str = Field(min_length=1, max_length=4000)
