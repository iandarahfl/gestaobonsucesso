"""Arquivos sintéticos no formato dos relatórios do SMSRio e do e-SUS Report (dados fictícios)."""


def html_xls(linhas: list[list[str]], th: bool = False) -> bytes:
    cab, *corpo = linhas
    tag = "th" if th else "td"
    h = "<tr>" + "".join(f"<{tag}>{c}</{tag}>" for c in cab) + "</tr>"
    b = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in l) + "</tr>" for l in corpo)
    return f'<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table>{h}{b}</table></body></html>'.encode()


FILA_COLS = ["CNS", "Nome", "Data de Nascimento", "Sexo", "Telefone", "Prontuario", "Nome do Medico", "Ordem na Fila",
             "Cod. do Procedimento", "Nome do Procedimento", "Especialidade", "Data de Entrada",
             "Tempo de Espera(em dias)", "CID", "Descricao do CID", "Possui cadastro na Regulacao?",
             "Fila Judicilizada", "Prioridade", "Lateralidade", "Complexidade", "Status", "Data de alteração do Status"]


def fila(status_b="EM FILA, AGUARDANDO CIRURGIA", alteracao_b="", sem_maria=False) -> bytes:
    linhas = [
        FILA_COLS,
        ["700000000000001", "MARIA TESTE", "1950-01-01", "FEMININO", "2199990000,2199990000", "1001.0", "DR A", "1",
         "407010010", "COLECISTECTOMIA", "CIRURGIA GERAL", "2023-01-10", "100", "K802", "CALCULO", "SER", "NÃO",
         "AMARELO", "NÃO SE APLICA", "MÉDIA", "EM FILA, AGUARDANDO CIRURGIA", ""],
        ["700000000000002", "JOSE TESTE", "2015-06-01", "MASCULINO", "", "", "DR B", "-",
         "404010010", "AMIGDALECTOMIA", "CIRURGIA OTORRINOLARINGOLOGIA", "2024-03-05", "-", "J350", "AMIGDALITE",
         "SISREG", "SIM", "VERDE", "AMBOS", "MÉDIA", status_b, alteracao_b],
        ["700000000000003", "ANA TESTE", "1980-02-02", "FEMININO", "", "1003", "DR A", "-",
         "407010010", "COLECISTECTOMIA", "CIRURGIA GERAL", "2022-05-01", "-", "K802", "CALCULO", "SER", "NÃO",
         "SEM INFORMAÇÃO", "NÃO SE APLICA", "ALTA", "ENCERRAMENTO ADMINISTRATIVO POR ÓBITO", "2024-01-01"],
    ]
    return html_xls([l for l in linhas if not (sem_maria and l[1] == "MARIA TESTE")])


def cirurgias(status="Realizada") -> bytes:
    cols = ["Data", "Sala", "Tipo", "Stand By", "Status", "Paciente", "Número CNS do Paciente", "Prontuario",
            "Cirurgioes", "Anestesistas", "Procedimentos", "Observacao", "Hora Entrada na Sala",
            "Inicio da Cirurgia", "Fim da Cirurgia", "Data Saída da Sala", "Horario Saída da Sala",
            "Justificativa Cancelamento"]
    return html_xls([
        cols,
        ["01/12/2026", "P1 - Sala cirúrgica 03", "Eletiva", "Não", status, "MARIA TESTE", '="700000000000001"', "1001",
         "MEDICO CIRURGIAO GERAL - DR A", "ANEST X", "COLECISTECTOMIA - Não se aplica", "FILA: 1", "07:30:00",
         "2026-12-01 07:45:00", "2026-12-01 09:00:00", "2026-12-01", "09:30:00", ""],
        ["01/12/2026", "P1 - Sala cirúrgica 03", "Eletiva", "Não", "Cancelada", "PEDRO TESTE", '="700000000000009"', "",
         "MEDICO UROLOGISTA - DR C", "", "RTU DE PROSTATA - Ambos", "SEM FILA", "10:00:00", "", "", "", "",
         "Condição clínica do paciente"],
        ["02/12/2026", "P2 - Sala cirúrgica 01", "Emergência", "Não", "Realizada", "LUIZ TESTE", '="700000000000008"', "",
         "MEDICO ORTOPEDISTA E TRAUMATOLOGISTA - DR D", "", "OSTEOSSINTESE - Direito", "", "22:00:00",
         "2026-12-02 22:10:00", "2026-12-03 00:30:00", "2026-12-03", "01:00:00", ""],
    ], th=True)


def leitos_hosp(quando: str = "") -> bytes:
    titulo = [f"\u200bRELAÇÃO DOS LEITOS HOSPITALARES{' EM ' + quando if quando else ''}"] * 6
    cols = ["NUM ENF", "LEITO", "NOME ENFERMARIA", "STATUS", "NÚMERO DO CNS DO PACIENTE", "NOME PACIENTE",
            "DATA INTERN", "MOTIVO IMPEDIMENTO"]
    return html_xls([
        titulo[: len(cols)], ["2269880 - HOSPITAL"] * len(cols), cols,
        ["121", "1", "ORTOPEDIA", "OCUPADO", '="700000000000001"', "MARIA TESTE", "01/11/2026 10:00:00", ""],
        ["121", "2", "ORTOPEDIA", "LIVRE", "", "", "", ""],
        ["241", "1", "OBSTETRICIA", "IMPEDIDO", "", "", "", "Estrutural - Goteira"],
        ["241", "2", "OBSTETRICIA", "RESERVADO", "", "", "", ""],
    ])


def leitos_unificado(quando: str) -> bytes:
    """Relação hospitalar com as macas da emergência coladas embaixo, no layout da emergência."""
    titulo = [f"\u200bRELAÇÃO DOS LEITOS HOSPITALARES EM {quando}"] * 12
    cols = ["NUM ENF", "LEITO", "NOME ENFERMARIA", "STATUS", "AIH GERADA PARA O PACIENTE", "NÚMERO DO CNS DO PACIENTE",
            "NOME PACIENTE", "SEXO", "DATA NASC", "IDADE", "DATA INTERN", "DATA INTERN LEITO"]
    v = [""] * 6
    return html_xls([
        titulo, ["2269880 - HOSPITAL"] * 12, cols,
        ["121", "1", "ORTOPEDIA", "OCUPADO", "", '="700000000000001"', "MARIA TESTE", "F", "", "", "01/11/2026 10:00:00", "01/11/2026 10:00:00"],
        ["241", "2", "OBSTETRICIA", "LIVRE"] + [""] * 8,
        ["111", "1", "SALA VERMELHA", "OCUPADO", "", '="700000000000009"', "JOSE TESTE", "M", "", "", "02/11/2026 08:00:00", ""],
        ["113", "1", "SALA AMARELA", "LIVRE"] + v + ["", ""],
        ["114", "2", "OBSERVAÇÃO", "OCUPADO"] + v + ["03/11/2026 07:00:00", ""],
    ])


def internacoes_csv() -> bytes:
    linhas = [
        "Período de: 01/12/2026 a 21/12/2026;;;",
        "Data Impressão: 21/12/2026 11:00;;;",
        ";;;",
        "DATA_INTERNACAO;ESPECIALIDADE;UNIDADE;ENFERMARIA;LEITO;PRONTUARIO;NOME;REGISTRO_(AIH/BE);PROCEDENCIA;"
        "IDADE_ANOS;IDADE_MES;SEXO;CID_INTERNACAO;CID_DESCRICAO;PROCEDIMENTO;DATA_ALTA;TIPO_DE_ALTA;CID_ALTA;"
        "CID_DESCRICAO;TEMPO_INTERNACAO;DATA_OBITO;MEDICO_ASSISTENTE;;",
        "01/12/2026;CIRURGIA GERAL;PREDIO 1 2º ANDAR ENFERMARIA 1;HFB P1 2ºA;121.01;1001;MARIA TESTE;900001;EXTERNO;"
        "76a ;0m;Feminino;K802;CALCULO;0407010010 - COLECISTECTOMIA;05/12/2026;ALTA MELHORADO;K802;CALCULO;4d 2h;;DR A;;",
        "02/12/2026;CLINICA MEDICA;ZZZZZZ;HFB P1 3ºA;131 01;1002;JOAO TESTE;900002;EXTERNO;60a ;0m;Masculino;I10;"
        "HIPERTENSAO;0303060000 - TRATAMENTO;10/12/2026;POR ÓBITO COM DECLARAÇÃO DE ÓBITO FORNECIDA PELO MÉDICO ASSISTENTE;"
        "I10;HIPERTENSAO;8d 0h;10/12/2026;DR B;;",
        "03/12/2026;UROLOGIA;PREDIO 1 4º ANDAR ENFERMARIA 5 UROLOGIA;HFB P1 4ºA;145.03;1003;CARLA TESTE;900003;EXTERNO;"
        "50a ;0m;Feminino;N20;CALCULO RENAL;0409010000 - NEFROLITOTOMIA;06/12/2026;ALTA POR EVASÃO;N20;CALCULO RENAL;3d 1h;;DR C;;",
    ]
    return "\r\n".join(linhas).encode("latin-1")


def impedimentos() -> bytes:
    cols = ["CNES", "Unidade", "Cod Enfermaria", "Leito", "Nome Enfermaria Atual", "Tipo Clínico", "Data Impedimento",
            "Motivo Impedimento", "CPF do Profissional Impedimento", "Data Liberação", "Motivo Liberação", "CPF Profissional Liberação"]
    return html_xls([
        cols,
        ["2269880", "HGB", "241", "1", "OBSTETRICIA", "GINECOLOGIA", "10/12/2026", "Estrutural - Goteira", "123", "", "", ""],
        ["2269880", "HGB", "121", "2", "ORTOPEDIA", "ORTOPEDIA", "01/12/2026", "Isolamento", "123", "05/12/2026", "OK", "456"],
        ["2269880", "HGB", "121", "1", "ORTOPEDIA", "ORTOPEDIA", "15/12/2026", "Estrutural - Elétrica", "123", "", "", ""],
    ], th=True)


def _xlsx(abas: dict[str, list[list]]) -> bytes:
    import io

    from openpyxl import Workbook

    wb = Workbook()
    wb.remove(wb.active)
    for nome, linhas in abas.items():
        ws = wb.create_sheet(nome)
        for linha in linhas:
            ws.append(linha)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


PROG_COLS = ["DATA", "PERFIL", "PRONTUÁRIO", "REGULAÇÃO", "FILA CIRÚGICA", "DATA DA INSERÇÃO", "NOME DO PACIENTE", "S I A",
             "MAPA CIRÚRGICO", "IDADE", "SEXO", "CLÍNICA", "MÉDICO", "PROCEDIMENTO", "PROVÁVEL ALTA", "LEITO"]


def programacao_xlsx() -> bytes:
    """Planilha de programação fictícia: abas por dia, cabeçalho na 7ª linha e rodapé QUANTITATIVO."""
    from datetime import datetime as dt

    topo = [[None]] * 5 + [["PROGRAMAÇÃO DE INTERNAÇÃO"]]
    rodape = [["QUANTITATIVO"], [1, "ADULTO FEMININA"]]

    def linha(d, pront, reg, nome, leito, *extra, perfil="ADULTO", sexo="F", clin="CIRURGIA GERAL"):
        return [dt(2026, 12, d), perfil, pront, reg, 7.0, dt(2026, 11, 1), nome, None, dt(2026, 12, d + 1), 50.0, sexo,
                clin, "DR A.", "COLECISTECTOMIA", dt(2026, 12, d + 2), leito, *extra]

    return _xlsx({
        "01": topo + [PROG_COLS, linha(1, 1001.0, "SISREG", "MARIA TESTE", "121/01"),
                      linha(1, 5555.0, "SER", "PEDRO TESTE", "222/04", sexo="M"),
                      linha(1, 7777.0, "SER", "ANA TESTE", "222/05", "CANCELADA")] + rodape,
        "02": topo + [PROG_COLS, linha(2, 1002.0, "TRATAMENTO CLINICO", "JOAO TESTE", "***", sexo="M", clin="CLINICA MEDICA")] + rodape,
        "03": topo + [PROG_COLS, linha(3, 1003.0, "EMERGENCIA", "CARLA TESTE", "146.05", clin="UROLOGIA")] + rodape,
        "04": topo + [PROG_COLS] + rodape,
    })


def controle_xlsx() -> bytes:
    from datetime import datetime as dt

    cols = ["DATA", "PRONT", "Fila cirurg", "NOME DO PACIENTE", "ID", "CLÍNICA SOLICITANTE ", "PROCEDIMENTOS",
            "CLÍNICA DE INTERNAÇÃO", "Enf/Leito", "OBSERVAÇÕES 1", "OBSERVAÇÕES 2", "Conferência \ncom ESUS Report"]
    return _xlsx({
        "Informes": [["x"]],
        "Internações eletivas": [
            cols,
            [dt(2026, 12, 1), "1001", dt(2026, 11, 1), "MARIA TESTE", "50", "CIRURGIA GERAL", "COLECISTECTOMIA", "cirurgia geral", "121/01", None, None, None],
            [dt(2026, 12, 1), "5555", dt(2026, 11, 1), "PEDRO TESTE", "50", "CIRURGIA GERAL", "COLECISTECTOMIA", "cirurgia geral", "222.04", None,
             "doc de internação não devolvido", None],
            [dt(2026, 12, 1), "8888", "NAO SE APLICA", "LUCAS TESTE", "40", "UROLOGIA", "RTU", "urologia", "145 02",
             "NÃO RELACIONADO NA PROGRAMAÇÃO", None, None],
        ],
    })
