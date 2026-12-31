"""Modelo de dados do sistema de gestão do HGB (Hospital Geral de Bonsucesso).

Cada fonte (SMSRio / e-SUS Report) alimenta sua própria tabela. As tabelas guardam
apenas as colunas usadas pelas telas (minimização de dados pessoais, LGPD).
"""

from .relogio import agora  # noqa: F401  (usado nos defaults)
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


class Perfil(StrEnum):
    SUPERADMIN = "superadmin"
    CHEFIA_NIR = "chefia_nir"
    ATUALIZACAO = "atualizacao"
    ANALISTA = "analista"
    DIRECAO = "direcao"
    SAPC = "sapc"


PERFIS_IMPORTACAO = {Perfil.SUPERADMIN, Perfil.CHEFIA_NIR, Perfil.ATUALIZACAO}
PERFIS_OBSERVACAO = {Perfil.SUPERADMIN, Perfil.CHEFIA_NIR, Perfil.ATUALIZACAO, Perfil.SAPC}
# Quem marca os checks de prontidão e os exames do SAPC ("quem pode mais pode menos").
PERFIS_SAPC = {Perfil.SUPERADMIN, Perfil.CHEFIA_NIR, Perfil.SAPC}


class TipoImportacao(StrEnum):
    FILA = "fila"  # Fila cirúrgica (SMSRio)
    CIRURGIAS = "cirurgias"  # Extração período salas cirúrgicas (SMSRio)
    LEITOS_HOSPITALAR = "leitos_hospitalar"  # Relação de leitos hospitalares (SMSRio)
    LEITOS_EMERGENCIA = "leitos_emergencia"  # Relação de leitos da emergência (SMSRio)
    MOVIMENTACAO = "movimentacao"  # Histórico de movimentação (SMSRio, 7 dias)
    INTERNACOES = "internacoes"  # Relatório de internação (e-SUS Report)
    IMPEDIMENTOS = "impedimentos"  # Histórico de impedimentos de leitos (SMSRio, até 31 dias)
    PROGRAMACAO = "programacao"  # Programação de internação do SAPC (planilha Google, uma aba por dia)
    CONTROLE_ELETIVAS = "controle_eletivas"  # Controle de transferências, aba "Internações eletivas"




# --------------------------------------------------------------------------- usuários


class Usuario(Base):
    __tablename__ = "usuarios"

    id: Mapped[int] = mapped_column(primary_key=True)
    nome: Mapped[str] = mapped_column(String(160))
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    senha_hash: Mapped[str] = mapped_column(String(200))
    perfil: Mapped[str] = mapped_column(String(30))
    ativo: Mapped[bool] = mapped_column(Boolean, default=True)
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)
    ultimo_acesso: Mapped[datetime | None] = mapped_column(DateTime)


class Auditoria(Base):
    """Registro de quem fez o quê (login, importação, observação, gestão de usuários)."""

    __tablename__ = "auditoria"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    acao: Mapped[str] = mapped_column(String(60))
    entidade: Mapped[str | None] = mapped_column(String(60))
    entidade_id: Mapped[str | None] = mapped_column(String(60))
    detalhes: Mapped[dict | None] = mapped_column(JSON)
    ip: Mapped[str | None] = mapped_column(String(60))
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, index=True)


class Importacao(Base):
    __tablename__ = "importacoes"

    id: Mapped[int] = mapped_column(primary_key=True)
    tipo: Mapped[str] = mapped_column(String(30), index=True)
    arquivo_nome: Mapped[str] = mapped_column(String(255))
    arquivo_sha256: Mapped[str] = mapped_column(String(64))
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    status: Mapped[str] = mapped_column(String(20), default="processando")  # processando|concluida|erro
    iniciado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)
    concluido_em: Mapped[datetime | None] = mapped_column(DateTime)
    referencia: Mapped[datetime | None] = mapped_column(DateTime)  # data/hora do censo, quando houver
    periodo_inicio: Mapped[date | None] = mapped_column(Date)
    periodo_fim: Mapped[date | None] = mapped_column(Date)
    linhas_lidas: Mapped[int] = mapped_column(Integer, default=0)
    inseridas: Mapped[int] = mapped_column(Integer, default=0)
    atualizadas: Mapped[int] = mapped_column(Integer, default=0)
    removidas: Mapped[int] = mapped_column(Integer, default=0)
    ignoradas: Mapped[int] = mapped_column(Integer, default=0)
    mensagem: Mapped[str | None] = mapped_column(Text)

    usuario: Mapped[Usuario | None] = relationship()


# --------------------------------------------------------------------------- fila cirúrgica


class FilaCirurgica(Base):
    """Uma solicitação da fila cirúrgica (chave: CNS + código do procedimento + data de entrada + lateralidade)."""

    __tablename__ = "fila_cirurgica"

    id: Mapped[int] = mapped_column(primary_key=True)
    chave: Mapped[str] = mapped_column(String(80), unique=True)
    cns: Mapped[str | None] = mapped_column(String(20), index=True)
    prontuario: Mapped[str | None] = mapped_column(String(20), index=True)
    nome: Mapped[str] = mapped_column(String(200))
    data_nascimento: Mapped[date | None] = mapped_column(Date)
    sexo: Mapped[str | None] = mapped_column(String(15))
    telefones: Mapped[str | None] = mapped_column(String(200))
    municipio: Mapped[str | None] = mapped_column(String(100))
    bairro: Mapped[str | None] = mapped_column(String(100))
    medico_solicitante: Mapped[str | None] = mapped_column(String(200))
    cod_procedimento: Mapped[str] = mapped_column(String(20), index=True)
    procedimento: Mapped[str] = mapped_column(String(300))
    especialidade: Mapped[str] = mapped_column(String(120), index=True)
    cid: Mapped[str | None] = mapped_column(String(20))
    cid_descricao: Mapped[str | None] = mapped_column(String(300))
    data_entrada: Mapped[date] = mapped_column(Date, index=True)
    status_origem: Mapped[str] = mapped_column(String(200))
    situacao: Mapped[str] = mapped_column(String(30), index=True)  # em_fila | melhora_clinica | encerrado
    motivo_saida: Mapped[str | None] = mapped_column(String(60))
    data_alteracao_status: Mapped[date | None] = mapped_column(Date)
    data_saida: Mapped[date | None] = mapped_column(Date, index=True)
    ordem_fila: Mapped[int | None] = mapped_column(Integer)
    tempo_espera_dias: Mapped[int | None] = mapped_column(Integer)
    regulacao: Mapped[str | None] = mapped_column(String(40))
    codigo_regulacao: Mapped[str | None] = mapped_column(String(30))
    judicializada: Mapped[bool] = mapped_column(Boolean, default=False)
    prioridade: Mapped[str | None] = mapped_column(String(30))
    lateralidade: Mapped[str | None] = mapped_column(String(30))
    complexidade: Mapped[str | None] = mapped_column(String(20))
    risco_cirurgico: Mapped[str | None] = mapped_column(String(40))
    data_risco_cirurgico: Mapped[date | None] = mapped_column(Date)
    hospital_origem: Mapped[str | None] = mapped_column(String(200))
    presente_ultima_importacao: Mapped[bool] = mapped_column(Boolean, default=True)
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, onupdate=agora)

    observacoes: Mapped[list["FilaObservacao"]] = relationship(
        back_populates="fila", order_by="FilaObservacao.criado_em"
    )


class FilaStatusHistorico(Base):
    """Mudanças de status percebidas entre importações (a planilha é uma foto do momento)."""

    __tablename__ = "fila_status_historico"

    id: Mapped[int] = mapped_column(primary_key=True)
    fila_id: Mapped[int] = mapped_column(ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), index=True)
    status_anterior: Mapped[str | None] = mapped_column(String(200))
    status_novo: Mapped[str] = mapped_column(String(200))
    data_alteracao: Mapped[date | None] = mapped_column(Date)
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))
    registrado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)


class FilaObservacao(Base):
    __tablename__ = "fila_observacoes"

    id: Mapped[int] = mapped_column(primary_key=True)
    fila_id: Mapped[int] = mapped_column(ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), index=True)
    texto: Mapped[str] = mapped_column(Text)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)

    fila: Mapped[FilaCirurgica] = relationship(back_populates="observacoes")
    usuario: Mapped[Usuario | None] = relationship()


# --------------------------------------------------------------------------- SAPC


class SapcGrupo(StrEnum):
    RISCO = "risco"
    EXAME = "exame"
    CONSULTA = "consulta"


class SapcSituacao(StrEnum):
    PENDENTE = "pendente"
    AGENDADO = "agendado"
    REALIZADO = "realizado"
    NAO_SE_APLICA = "nao_se_aplica"


class SapcCatalogo(Base):
    """Itens que o SAPC acompanha: risco cirúrgico, exames e consultas pré-operatórias (editável pelo superadmin).

    Risco e consultas ativos valem para todo paciente; exames entram paciente a paciente.
    """

    __tablename__ = "sapc_catalogo"
    __table_args__ = (UniqueConstraint("grupo", "nome"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    grupo: Mapped[str] = mapped_column(String(20), index=True)
    nome: Mapped[str] = mapped_column(String(80))
    validade_dias: Mapped[int] = mapped_column(Integer, default=180)
    ordem: Mapped[int] = mapped_column(Integer, default=0)
    ativo: Mapped[bool] = mapped_column(Boolean, default=True)


class SapcItem(Base):
    """Situação de um item do catálogo para uma solicitação da fila."""

    __tablename__ = "sapc_itens"
    __table_args__ = (UniqueConstraint("fila_id", "catalogo_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    fila_id: Mapped[int] = mapped_column(ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), index=True)
    catalogo_id: Mapped[int] = mapped_column(ForeignKey("sapc_catalogo.id"), index=True)
    situacao: Mapped[str] = mapped_column(String(20), default=SapcSituacao.PENDENTE.value)
    data_agendada: Mapped[date | None] = mapped_column(Date)
    data_realizacao: Mapped[date | None] = mapped_column(Date)
    validade_dias: Mapped[int | None] = mapped_column(Integer)
    observacao: Mapped[str | None] = mapped_column(String(300))
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, onupdate=agora)
    atualizado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))

    catalogo: Mapped[SapcCatalogo] = relationship()
    atualizado_por: Mapped[Usuario | None] = relationship()


class SapcHistorico(Base):
    """Cada mudança feita pelo SAPC num item (quem, quando, de que situação para qual)."""

    __tablename__ = "sapc_historico"

    id: Mapped[int] = mapped_column(primary_key=True)
    fila_id: Mapped[int] = mapped_column(ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), index=True)
    item_nome: Mapped[str] = mapped_column(String(80))
    acao: Mapped[str] = mapped_column(String(20))  # alterado | incluido | removido
    situacao_anterior: Mapped[str | None] = mapped_column(String(20))
    situacao_nova: Mapped[str | None] = mapped_column(String(20))
    detalhe: Mapped[str | None] = mapped_column(String(300))
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)

    usuario: Mapped[Usuario | None] = relationship()


# --------------------------------------------------------------------------- centro cirúrgico


class SalaCirurgica(Base):
    __tablename__ = "salas_cirurgicas"

    id: Mapped[int] = mapped_column(primary_key=True)
    nome: Mapped[str] = mapped_column(String(120), unique=True)  # ex.: "P1 - Sala cirúrgica 03"
    predio: Mapped[str | None] = mapped_column(String(20))
    ativa: Mapped[bool] = mapped_column(Boolean, default=True)
    considerar_nos_totais: Mapped[bool] = mapped_column(Boolean, default=True)


class SalaGrade(Base):
    """Grade de horários disponibilizados por sala (base da taxa de utilização). A definir com o HGB."""

    __tablename__ = "salas_grade"

    id: Mapped[int] = mapped_column(primary_key=True)
    sala_id: Mapped[int] = mapped_column(ForeignKey("salas_cirurgicas.id", ondelete="CASCADE"))
    dia_semana: Mapped[int] = mapped_column(Integer)  # 0 = segunda ... 6 = domingo
    minutos_disponiveis: Mapped[int] = mapped_column(Integer)
    especialidade: Mapped[str | None] = mapped_column(String(120))
    vigente_de: Mapped[date] = mapped_column(Date)
    vigente_ate: Mapped[date | None] = mapped_column(Date)


class OcupacaoEspecialidade(Base):
    """Mapeia a ocupação do cirurgião (ex.: MEDICO UROLOGISTA) para a especialidade da tela."""

    __tablename__ = "ocupacao_especialidade"

    id: Mapped[int] = mapped_column(primary_key=True)
    ocupacao: Mapped[str] = mapped_column(String(160), unique=True)
    especialidade: Mapped[str] = mapped_column(String(120))


class Cirurgia(Base):
    """Uma linha da extração de salas cirúrgicas. Sem ID na origem: cada importação substitui o período."""

    __tablename__ = "cirurgias"
    __table_args__ = (Index("ix_cirurgias_data_sala", "data", "sala"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[date] = mapped_column(Date, index=True)
    sala: Mapped[str] = mapped_column(String(120))
    tipo: Mapped[str | None] = mapped_column(String(30))  # Eletiva | Emergência
    stand_by: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(20), index=True)  # Realizada | Cancelada | Atrasada | Agendada
    paciente: Mapped[str] = mapped_column(String(200))
    cns: Mapped[str | None] = mapped_column(String(20), index=True)
    prontuario: Mapped[str | None] = mapped_column(String(20))
    unidade_emergencia: Mapped[str | None] = mapped_column(String(200))
    cirurgioes: Mapped[str | None] = mapped_column(Text)
    ocupacao_cirurgiao: Mapped[str | None] = mapped_column(String(160))
    anestesistas: Mapped[str | None] = mapped_column(Text)
    procedimento: Mapped[str] = mapped_column(String(400))
    lateralidade: Mapped[str | None] = mapped_column(String(30))
    especialidade: Mapped[str | None] = mapped_column(String(120), index=True)
    complexidade: Mapped[str | None] = mapped_column(String(20))
    observacao: Mapped[str | None] = mapped_column(Text)
    posicao_fila: Mapped[int | None] = mapped_column(Integer)
    sem_fila: Mapped[bool] = mapped_column(Boolean, default=False)
    entrada_sala: Mapped[datetime | None] = mapped_column(DateTime)
    inicio_anestesia: Mapped[datetime | None] = mapped_column(DateTime)
    inicio_cirurgia: Mapped[datetime | None] = mapped_column(DateTime)
    fim_cirurgia: Mapped[datetime | None] = mapped_column(DateTime)
    saida_sala: Mapped[datetime | None] = mapped_column(DateTime)
    justificativa_cancelamento: Mapped[str | None] = mapped_column(String(200))
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))


# --------------------------------------------------------------------------- leitos


class Leito(Base):
    """Cadastro de leitos. Enfermaria de 3 dígitos = prédio, andar, enfermaria (121 = P1, 2º andar, enf. 1)."""

    __tablename__ = "leitos"
    __table_args__ = (UniqueConstraint("tipo", "enfermaria_num", "leito"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tipo: Mapped[str] = mapped_column(String(20))  # hospitalar | emergencia
    enfermaria_num: Mapped[str] = mapped_column(String(10))
    leito: Mapped[str] = mapped_column(String(10))
    predio: Mapped[int | None] = mapped_column(Integer)
    andar: Mapped[int | None] = mapped_column(Integer)
    enfermaria: Mapped[int | None] = mapped_column(Integer)
    setor: Mapped[str | None] = mapped_column(String(120))  # NOME ENFERMARIA / NOME SALA
    virtual: Mapped[bool] = mapped_column(Boolean, default=False)
    ativo: Mapped[bool] = mapped_column(Boolean, default=True)

    @property
    def codigo(self) -> str:
        return f"{self.enfermaria_num}.{str(self.leito).zfill(2)}"


class CensoLeito(Base):
    """Situação de um leito numa importação da Relação de Leitos (foto do momento)."""

    __tablename__ = "censo_leitos"
    __table_args__ = (Index("ix_censo_import_leito", "importacao_id", "leito_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    importacao_id: Mapped[int] = mapped_column(ForeignKey("importacoes.id", ondelete="CASCADE"))
    referencia: Mapped[datetime] = mapped_column(DateTime, index=True)
    leito_id: Mapped[int] = mapped_column(ForeignKey("leitos.id"))
    status: Mapped[str] = mapped_column(String(20))  # OCUPADO | LIVRE | IMPEDIDO | RESERVADO | ...
    cns: Mapped[str | None] = mapped_column(String(20))
    prontuario: Mapped[str | None] = mapped_column(String(20))
    paciente: Mapped[str | None] = mapped_column(String(200))
    sexo: Mapped[str | None] = mapped_column(String(5))
    data_nascimento: Mapped[date | None] = mapped_column(Date)
    aih: Mapped[str | None] = mapped_column(String(20))
    data_internacao: Mapped[datetime | None] = mapped_column(DateTime)
    data_internacao_leito: Mapped[datetime | None] = mapped_column(DateTime)
    cid: Mapped[str | None] = mapped_column(String(20))
    codigo_ser: Mapped[str | None] = mapped_column(String(20))
    motivo_impedimento: Mapped[str | None] = mapped_column(String(120))
    data_impedimento: Mapped[datetime | None] = mapped_column(DateTime)
    reserva_paciente: Mapped[str | None] = mapped_column(String(200))
    reserva_solicitada_em: Mapped[datetime | None] = mapped_column(DateTime)
    reserva_previsao: Mapped[datetime | None] = mapped_column(DateTime)
    situacao_permanencia: Mapped[str | None] = mapped_column(String(120))
    modo_ventilatorio: Mapped[str | None] = mapped_column(String(80))
    longa_permanencia: Mapped[bool] = mapped_column(Boolean, default=False)
    cronico: Mapped[bool] = mapped_column(Boolean, default=False)

    leito: Mapped[Leito] = relationship()


class PassagemLeito(Base):
    """Histórico de movimentação: uma passagem do paciente por um leito."""

    __tablename__ = "passagens_leito"

    id: Mapped[int] = mapped_column(primary_key=True)
    chave: Mapped[str] = mapped_column(String(80), unique=True)
    cns: Mapped[str | None] = mapped_column(String(20), index=True)
    paciente: Mapped[str] = mapped_column(String(200))
    grupo: Mapped[str | None] = mapped_column(String(60))
    tipo_clinico: Mapped[str | None] = mapped_column(String(80))
    enfermaria_num: Mapped[str] = mapped_column(String(10))
    leito: Mapped[str] = mapped_column(String(10))
    entrada: Mapped[datetime] = mapped_column(DateTime, index=True)
    saida: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    transferencia_interna: Mapped[bool] = mapped_column(Boolean, default=False)
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))


class ImpedimentoLeito(Base):
    """Um bloqueio de leito do histórico de impedimentos do SMSRio (início, motivo e liberação).

    Os CPFs dos profissionais que constam no relatório não são gravados.
    """

    __tablename__ = "impedimentos_leito"

    id: Mapped[int] = mapped_column(primary_key=True)
    chave: Mapped[str] = mapped_column(String(120), unique=True)
    enfermaria_num: Mapped[str] = mapped_column(String(10), index=True)
    leito: Mapped[str] = mapped_column(String(10))
    setor: Mapped[str | None] = mapped_column(String(120))
    tipo_clinico: Mapped[str | None] = mapped_column(String(120))
    data_impedimento: Mapped[date] = mapped_column(Date, index=True)
    motivo: Mapped[str | None] = mapped_column(String(160))
    data_liberacao: Mapped[date | None] = mapped_column(Date, index=True)
    motivo_liberacao: Mapped[str | None] = mapped_column(String(200))
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, onupdate=agora)

    @property
    def codigo(self) -> str:
        return f"{self.enfermaria_num}.{str(self.leito).zfill(2)}"


class Internacao(Base):
    """Relatório de internação do e-SUS Report: uma linha por AIH/BE, com o tipo de alta."""

    __tablename__ = "internacoes"

    id: Mapped[int] = mapped_column(primary_key=True)
    registro: Mapped[str] = mapped_column(String(30), unique=True)  # REGISTRO_(AIH/BE)
    data_internacao: Mapped[date] = mapped_column(Date, index=True)
    especialidade: Mapped[str | None] = mapped_column(String(120), index=True)
    unidade: Mapped[str | None] = mapped_column(String(200))
    enfermaria: Mapped[str | None] = mapped_column(String(60))
    leito_codigo: Mapped[str | None] = mapped_column(String(20))
    leito_virtual: Mapped[bool] = mapped_column(Boolean, default=False)
    emergencia: Mapped[bool] = mapped_column(Boolean, default=False)
    prontuario: Mapped[str | None] = mapped_column(String(20), index=True)
    paciente: Mapped[str] = mapped_column(String(200))
    idade_anos: Mapped[int | None] = mapped_column(Integer)
    sexo: Mapped[str | None] = mapped_column(String(15))
    cid_internacao: Mapped[str | None] = mapped_column(String(20))
    cid_internacao_descricao: Mapped[str | None] = mapped_column(String(300))
    procedimento_cod: Mapped[str | None] = mapped_column(String(15))
    procedimento: Mapped[str | None] = mapped_column(String(300))
    data_alta: Mapped[date | None] = mapped_column(Date, index=True)
    tipo_alta: Mapped[str | None] = mapped_column(String(120))
    grupo_alta: Mapped[str | None] = mapped_column(String(20))  # alta | obito | transferencia | evasao | outros
    cid_alta: Mapped[str | None] = mapped_column(String(20))
    tempo_internacao_horas: Mapped[int | None] = mapped_column(Integer)
    data_obito: Mapped[date | None] = mapped_column(Date)
    medico_assistente: Mapped[str | None] = mapped_column(String(200))
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, onupdate=agora)


# --------------------------------------------------------------------------- programação SAPC


class ProgTipo(StrEnum):
    ELETIVA = "eletiva"  # SISREG, SER ou sem informação
    TRATAMENTO_CLINICO = "tratamento_clinico"
    EMERGENCIA = "emergencia"


class Desfecho(StrEnum):
    AGUARDANDO = "aguardando"  # ainda dentro da janela (até 3 dias depois da data programada)
    SEM_ESUS = "sem_esus"  # o relatório de internação do e-SUS ainda não cobre o dia programado
    INTERNOU = "internou"
    LEITO_VIRTUAL = "leito_virtual"
    NAO_INTERNOU = "nao_internou"
    CANCELADA = "cancelada"


class ProgramacaoInternacao(Base):
    """Paciente programado para internar num dia (eletiva, tratamento clínico ou emergência).

    A conferência automática procura no relatório de internação do e-SUS o mesmo prontuário
    internado entre 1 dia antes e 3 dias depois da data programada. O desfecho manual, quando
    preenchido na conferência, prevalece sobre o automático.
    """

    __tablename__ = "programacao_internacao"
    __table_args__ = (Index("ix_prog_data_pront", "data_programada", "prontuario_chave"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    data_programada: Mapped[date] = mapped_column(Date, index=True)
    data_cirurgia: Mapped[date | None] = mapped_column(Date)  # mapa cirúrgico
    tipo: Mapped[str] = mapped_column(String(20), index=True, default=ProgTipo.ELETIVA.value)
    perfil: Mapped[str | None] = mapped_column(String(30))  # ADULTO, PED...
    regulacao: Mapped[str | None] = mapped_column(String(30))  # SISREG | SER | TRATAMENTO CLINICO | EMERGENCIA
    prontuario: Mapped[str | None] = mapped_column(String(20))
    prontuario_chave: Mapped[str | None] = mapped_column(String(20), index=True)  # só dígitos, sem zeros à esquerda
    nome: Mapped[str | None] = mapped_column(String(200))
    idade: Mapped[str | None] = mapped_column(String(20))
    sexo: Mapped[str | None] = mapped_column(String(10))
    clinica: Mapped[str | None] = mapped_column(String(80), index=True)
    medico: Mapped[str | None] = mapped_column(String(120))
    procedimento: Mapped[str | None] = mapped_column(String(300))
    posicao_fila: Mapped[int | None] = mapped_column(Integer)
    data_insercao_fila: Mapped[date | None] = mapped_column(Date)
    provavel_alta: Mapped[date | None] = mapped_column(Date)
    leito_programado: Mapped[str | None] = mapped_column(String(10))  # 222/01
    leito_texto: Mapped[str | None] = mapped_column(String(120))  # como veio na planilha
    nao_necessita_leito: Mapped[bool] = mapped_column(Boolean, default=False)
    cancelada: Mapped[bool] = mapped_column(Boolean, default=False)
    observacao: Mapped[str | None] = mapped_column(String(500))
    fora_programacao: Mapped[bool] = mapped_column(Boolean, default=False)  # só apareceu no controle
    fila_id: Mapped[int | None] = mapped_column(ForeignKey("fila_cirurgica.id", ondelete="SET NULL"), index=True)
    origem: Mapped[str] = mapped_column(String(20), default="importacao")  # importacao | controle | sistema
    importacao_id: Mapped[int | None] = mapped_column(ForeignKey("importacoes.id"))
    # conferência automática (e-SUS)
    desfecho_auto: Mapped[str] = mapped_column(String(20), default=Desfecho.AGUARDANDO.value, index=True)
    internacao_id: Mapped[int | None] = mapped_column(ForeignKey("internacoes.id", ondelete="SET NULL"))
    data_internacao: Mapped[date | None] = mapped_column(Date)
    leito_real: Mapped[str | None] = mapped_column(String(10))
    especialidade_real: Mapped[str | None] = mapped_column(String(120))
    # conferência manual da planilha de controle (histórico) e do sistema
    controle_desfecho: Mapped[str | None] = mapped_column(String(20))
    controle_clinica: Mapped[str | None] = mapped_column(String(80))
    controle_leito: Mapped[str | None] = mapped_column(String(10))
    controle_obs: Mapped[str | None] = mapped_column(String(500))
    desfecho_manual: Mapped[str | None] = mapped_column(String(20))
    motivo_nao_internacao: Mapped[str | None] = mapped_column(String(60))
    folha_devolvida: Mapped[bool | None] = mapped_column(Boolean)
    documento_devolvido: Mapped[bool | None] = mapped_column(Boolean)
    obs_conferencia: Mapped[str | None] = mapped_column(String(500))
    conferido_em: Mapped[datetime | None] = mapped_column(DateTime)
    conferido_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    criado_em: Mapped[datetime] = mapped_column(DateTime, default=agora)
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, default=agora, onupdate=agora)

    conferido_por: Mapped[Usuario | None] = relationship()

    @property
    def desfecho(self) -> str:
        if self.cancelada:
            return Desfecho.CANCELADA.value
        return self.desfecho_manual or self.desfecho_auto


__all__ = [n for n in dir() if not n.startswith("_") and n not in {"func"}]
