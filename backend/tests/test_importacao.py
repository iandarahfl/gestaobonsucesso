from datetime import date

import pytest
from sqlalchemy import select

from app import models as m
from app.importers.fontes import classificar_status_fila, detectar_tipo, grupo_alta, horas
from app.importers.leitura import codigo, ler_tabela, telefones
from app.importers.servico import importar_arquivo
from app.importers.tipos import ErroImportacao

from . import amostras


def test_conversoes():
    assert codigo('="709209227293430"') == "709209227293430"
    assert codigo("8135953.0") == "8135953"
    assert codigo("-") is None
    assert telefones("2126924779,2126924779,21965236232") == "2126924779, 21965236232"
    assert horas("5d 22h") == 142
    assert grupo_alta("ALTA POR EVASÃO") == "evasao"
    assert grupo_alta("POR ÓBITO COM DECLARAÇÃO") == "obito"
    assert classificar_status_fila("ENCERRAMENTO ADMINISTRATIVO POR CIRURGIA REALIZADA NO SERVIÇO") == (
        "encerrado", "Cirurgia realizada (serviço)")
    assert classificar_status_fila("EM FILA, AGUARDANDO CIRURGIA") == ("em_fila", None)


@pytest.mark.parametrize("conteudo,tipo", [
    (amostras.fila(), m.TipoImportacao.FILA),
    (amostras.cirurgias(), m.TipoImportacao.CIRURGIAS),
    (amostras.leitos_hosp(), m.TipoImportacao.LEITOS_HOSPITALAR),
    (amostras.internacoes_csv(), m.TipoImportacao.INTERNACOES),
])
def test_detecta_tipo(conteudo, tipo):
    assert detectar_tipo(ler_tabela(conteudo)) == tipo


def test_excel_salvo_como_pagina_web_sem_tabela():
    casca = b'<html><head><link id="shLink" href="exportacao_arquivos/sheet001.htm"></head><body></body></html>'
    with pytest.raises(ErroImportacao, match="página"):
        ler_tabela(casca)


def test_fila_atualiza_e_registra_historico(db):
    importar_arquivo(db, amostras.fila(), "fila.xls")
    regs = {f.nome: f for f in db.scalars(select(m.FilaCirurgica))}
    assert len(regs) == 3
    assert regs["MARIA TESTE"].prontuario == "1001"
    assert regs["MARIA TESTE"].telefones == "2199990000"
    assert regs["JOSE TESTE"].judicializada and regs["JOSE TESTE"].ordem_fila is None
    assert regs["ANA TESTE"].situacao == "encerrado" and regs["ANA TESTE"].data_saida == date(2024, 1, 1)

    imp2 = importar_arquivo(db, amostras.fila(
        "ENCERRAMENTO ADMINISTRATIVO POR CIRURGIA REALIZADA NO SERVIÇO", "2026-12-01"), "fila.xls")
    assert imp2.inseridas == 0 and imp2.atualizadas == 3
    jose = db.scalar(select(m.FilaCirurgica).where(m.FilaCirurgica.nome == "JOSE TESTE"))
    assert jose.motivo_saida == "Cirurgia realizada (serviço)"
    hist = db.scalars(select(m.FilaStatusHistorico).where(m.FilaStatusHistorico.fila_id == jose.id)).all()
    assert [h.status_novo for h in hist][-1].startswith("ENCERRAMENTO")


def test_cirurgias_substituem_periodo(db):
    importar_arquivo(db, amostras.fila(), "fila.xls")
    importar_arquivo(db, amostras.cirurgias("Agendada"), "salas.xls")
    imp = importar_arquivo(db, amostras.cirurgias("Realizada"), "salas.xls")
    assert imp.removidas == 3 and imp.inseridas == 3
    c = db.scalar(select(m.Cirurgia).where(m.Cirurgia.paciente == "MARIA TESTE"))
    assert c.status == "Realizada" and c.especialidade == "CIRURGIA GERAL"
    assert c.procedimento == "COLECISTECTOMIA" and c.lateralidade == "Não se aplica"
    assert c.complexidade == "MÉDIA" and c.posicao_fila == 1
    luiz = db.scalar(select(m.Cirurgia).where(m.Cirurgia.paciente == "LUIZ TESTE"))
    assert luiz.saida_sala.day == 3  # saída no dia seguinte


def test_leitos_e_internacoes(db):
    importar_arquivo(db, amostras.leitos_hosp(), "RelacaoLeitos.xls")
    leito = db.scalar(select(m.Leito).where(m.Leito.enfermaria_num == "241", m.Leito.leito == "1"))
    assert (leito.predio, leito.andar, leito.enfermaria) == (2, 4, 1)
    assert db.query(m.CensoLeito).count() == 4

    importar_arquivo(db, amostras.internacoes_csv(), "relatorio-internacao.csv")
    regs = {i.registro: i for i in db.scalars(select(m.Internacao))}
    assert regs["900002"].leito_virtual and regs["900002"].grupo_alta == "obito"
    assert regs["900001"].procedimento_cod == "0407010010" and regs["900001"].tempo_internacao_horas == 98
    assert regs["900003"].grupo_alta == "evasao"


def test_fila_quem_some_da_exportacao_sai_da_fila(db):
    importar_arquivo(db, amostras.fila(), "fila.xls")
    imp = importar_arquivo(db, amostras.fila(sem_maria=True), "fila.xls")
    maria = db.scalar(select(m.FilaCirurgica).where(m.FilaCirurgica.nome == "MARIA TESTE"))
    assert not maria.presente_ultima_importacao and maria.data_saida == imp.iniciado_em.date()
    assert maria.motivo_saida == "Fora da última exportação do SMSRio" and maria.situacao != "encerrado"
    # se voltar na exportação seguinte, volta para a fila
    importar_arquivo(db, amostras.fila(), "fila.xls")
    db.refresh(maria)
    assert maria.presente_ultima_importacao and maria.data_saida is None and maria.motivo_saida is None
