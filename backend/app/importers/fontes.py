"""Importadores de cada relatório. Cada função recebe a tabela bruta e grava no banco."""

from __future__ import annotations

import re
from datetime import datetime

import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import models as m
from ..relogio import agora as agora_local
from .leitura import (
    codigo,
    com_cabecalho,
    combinar,
    data,
    data_hora,
    inteiro,
    norm,
    sim_nao,
    telefones,
    texto,
)
from .tipos import ErroImportacao, Resultado

# ------------------------------------------------------------------ detecção do tipo

ASSINATURAS: dict[m.TipoImportacao, list[str]] = {
    m.TipoImportacao.FILA: ["CNS", "Cod. do Procedimento", "Data de Entrada", "Status"],
    m.TipoImportacao.CIRURGIAS: ["Data", "Sala", "Status", "Procedimentos", "Hora Entrada na Sala"],
    m.TipoImportacao.LEITOS_HOSPITALAR: ["NUM ENF", "LEITO", "NOME ENFERMARIA", "STATUS"],
    m.TipoImportacao.LEITOS_EMERGENCIA: ["NUM ENF", "MACA", "NOME SALA", "STATUS"],
    m.TipoImportacao.MOVIMENTACAO: ["Enfermaria", "Leito", "Data/Hora da Internação", "Transf. Interna"],
    m.TipoImportacao.INTERNACOES: ["DATA_INTERNACAO", "REGISTRO_(AIH/BE)", "TIPO_DE_ALTA"],
    m.TipoImportacao.IMPEDIMENTOS: ["Cod Enfermaria", "Leito", "Data Impedimento", "Motivo Impedimento", "Data Liberação"],
}


def detectar_tipo(bruto: pd.DataFrame) -> m.TipoImportacao:
    for i in range(min(15, len(bruto))):
        linha = {norm(v) for v in bruto.iloc[i].tolist()}
        for tipo, cols in ASSINATURAS.items():
            if {norm(c) for c in cols}.issubset(linha):
                return tipo
    raise ErroImportacao(
        "Não reconheci o relatório. Envie um dos relatórios do SMSRio (fila cirúrgica, salas cirúrgicas, "
        "relação de leitos, histórico de movimentação, histórico de impedimentos) ou o relatório de internação do e-SUS Report."
    )


def _col(row: pd.Series, *nomes: str):
    for n in nomes:
        k = norm(n)
        if k in row.index:
            return row[k]
    return None


# ------------------------------------------------------------------ fila cirúrgica

MOTIVOS_SAIDA = [
    ("CIRURGIA REALIZADA NO SERVICO", "Cirurgia realizada (serviço)"),
    ("CIRURGIA REALIZADA", "Cirurgia realizada (outro)"),
    ("FORA DO PERFIL", "Fora do perfil"),
    ("AUSENCIA DE INDICACAO", "Sem indicação cirúrgica"),
    ("OBITO", "Óbito"),
    ("FALHAS NAS TENTATIVAS", "Falha de contato"),
    ("CONTATO", "Falha de contato"),
    ("DESIST", "Desistência"),
    ("MELHORA", "Sem melhora clínica"),
]


MOTIVO_AUSENTE = "Fora da última exportação do SMSRio"


def classificar_status_fila(status: str) -> tuple[str, str | None]:
    """Devolve (situação, motivo de saída) a partir do status do SMSRio."""
    s = norm(status)
    if s.startswith("ENCERRAMENTO") or s.startswith("CANCEL"):
        for chave, motivo in MOTIVOS_SAIDA:
            if chave in s:
                return "encerrado", motivo
        return "encerrado", "Outros"
    if "MELHORA" in s:
        return "melhora_clinica", None
    return "em_fila", None


def _base_chave(chave: str) -> str:
    """Parte da chave sem a lateralidade (paciente | procedimento | data de entrada)."""
    return "|".join(chave.split("|")[:3])


def _casar_fila(existentes: dict[str, m.FilaCirurgica], linhas: dict[str, pd.Series]) -> dict[str, m.FilaCirurgica]:
    """Liga cada chave da planilha ao registro já gravado.

    Além da chave exata, aproveita o registro do mesmo paciente, procedimento e data gravado sem a lateralidade
    na chave (formato antigo) ou com a lateralidade corrigida depois no SMSRio. Assim as observações, os checks
    do SAPC e o histórico continuam na mesma solicitação.
    """
    casados = {k: existentes[k] for k in linhas if k in existentes}
    livres: dict[str, list[m.FilaCirurgica]] = {}
    for k, f in existentes.items():
        if k not in linhas:
            livres.setdefault(_base_chave(k), []).append(f)
    for mesmo_lado in (True, False):
        for k, row in linhas.items():
            if k in casados:
                continue
            candidatos = livres.get(_base_chave(k), [])
            lado = norm(_col(row, "Lateralidade"))
            f = next((c for c in candidatos if not mesmo_lado or norm(c.lateralidade) == lado), None)
            if f is not None:
                candidatos.remove(f)
                casados[k] = f
    return casados


def importar_fila(db: Session, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    df = com_cabecalho(bruto, ASSINATURAS[m.TipoImportacao.FILA])
    r = Resultado(linhas_lidas=len(df))
    existentes = {f.chave: f for f in db.scalars(select(m.FilaCirurgica))}
    sem_dados = repetidas = 0

    # A lateralidade faz parte da chave: olho direito e olho esquerdo, pedidos no mesmo dia, são duas solicitações.
    linhas: dict[str, pd.Series] = {}
    abertas: dict[str, bool] = {}
    conflito: set[str] = set()
    for _, row in df.iterrows():
        cns = codigo(_col(row, "CNS"))
        cod = codigo(_col(row, "Cod. do Procedimento"))
        entrada = data(_col(row, "Data de Entrada"))
        nome = texto(_col(row, "Nome"))
        if not (cod and entrada and (cns or nome)):
            r.ignoradas += 1
            sem_dados += 1
            continue
        pront = codigo(_col(row, "Prontuario"))
        chave = f"{cns or 'P' + (pront or norm(nome))}|{cod}|{entrada.isoformat()}|{norm(_col(row, 'Lateralidade'))[:14]}"
        aberta = classificar_status_fila(texto(_col(row, "Status")) or "SEM STATUS")[0] != "encerrado"
        if chave in linhas:
            r.ignoradas += 1
            repetidas += 1
            if aberta != abertas[chave]:
                conflito.add(chave)
            # enquanto o SMSRio mantiver uma delas aberta, o paciente continua em fila
            if not aberta or abertas[chave]:
                continue
        linhas[chave], abertas[chave] = row, aberta
    casados = _casar_fila(existentes, linhas)
    vistos = {id(f) for f in casados.values()}

    for chave, row in linhas.items():
        cns = codigo(_col(row, "CNS"))
        cod = codigo(_col(row, "Cod. do Procedimento"))
        entrada = data(_col(row, "Data de Entrada"))
        nome = texto(_col(row, "Nome"))
        pront = codigo(_col(row, "Prontuario"))
        status = texto(_col(row, "Status")) or "SEM STATUS"
        situacao, motivo = classificar_status_fila(status)
        alteracao = data(_col(row, "Data de alteração do Status", "Data de alteracao do Status"))
        valores = dict(
            cns=cns,
            prontuario=pront,
            nome=nome or "",
            data_nascimento=data(_col(row, "Data de Nascimento")),
            sexo={"MASCULINO": "Masculino", "FEMININO": "Feminino"}.get(norm(_col(row, "Sexo")), texto(_col(row, "Sexo"))),
            telefones=telefones(_col(row, "Telefone")),
            municipio=texto(_col(row, "Municipio")),
            bairro=texto(_col(row, "Bairro")),
            medico_solicitante=texto(_col(row, "Nome do Medico")),
            cod_procedimento=cod,
            procedimento=texto(_col(row, "Nome do Procedimento")) or cod,
            especialidade=texto(_col(row, "Especialidade")) or "NÃO INFORMADA",
            cid=texto(_col(row, "CID")),
            cid_descricao=texto(_col(row, "Descricao do CID", "Descrição do CID")),
            data_entrada=entrada,
            status_origem=status,
            situacao=situacao,
            motivo_saida=motivo,
            data_alteracao_status=alteracao,
            data_saida=alteracao if situacao == "encerrado" else None,
            ordem_fila=inteiro(_col(row, "Ordem na Fila")),
            tempo_espera_dias=inteiro(_col(row, "Tempo de Espera(em dias)")),
            regulacao=texto(_col(row, "Possui cadastro na Regulacao?")),
            codigo_regulacao=codigo(_col(row, "Codigo do SISREG/SER")),
            judicializada=sim_nao(_col(row, "Fila Judicilizada", "Fila Judicializada")),
            prioridade=texto(_col(row, "Prioridade")),
            lateralidade=texto(_col(row, "Lateralidade")),
            complexidade=texto(_col(row, "Complexidade")),
            risco_cirurgico=texto(_col(row, "Risco Cirurgico")),
            data_risco_cirurgico=data(_col(row, "Data do Risco Cirurgico")),
            hospital_origem=texto(_col(row, "Hospital de Origem")),
            presente_ultima_importacao=True,
            importacao_id=imp.id,
        )
        atual = casados.get(chave)
        if atual is None:
            atual = m.FilaCirurgica(chave=chave, **valores)
            db.add(atual)
            db.flush()
            db.add(m.FilaStatusHistorico(fila_id=atual.id, status_anterior=None, status_novo=status,
                                         data_alteracao=alteracao or entrada, importacao_id=imp.id))
            r.inseridas += 1
        else:
            if atual.status_origem != status:
                db.add(m.FilaStatusHistorico(fila_id=atual.id, status_anterior=atual.status_origem,
                                             status_novo=status, data_alteracao=alteracao, importacao_id=imp.id))
            atual.chave = chave
            for k, v in valores.items():
                setattr(atual, k, v)
            r.atualizadas += 1

    # A exportação do SMSRio traz o histórico inteiro (abertas e encerradas). Quem some dela foi excluído ou
    # refeito no SMSRio (ex.: data de entrada corrigida): sai da fila na data da importação, sem contar como saída.
    hoje = (imp.iniciado_em or agora_local()).date()
    ausentes = [f for f in existentes.values() if id(f) not in vistos and (f.presente_ultima_importacao or f.data_saida is None)]
    # planilha parcial (filtrada por especialidade, por exemplo): só marca, não tira ninguém da fila
    parcial = len(ausentes) > max(50, 0.1 * len(existentes))
    if parcial:
        r.avisos.append(f"{len(ausentes)} solicitações não vieram nesta planilha. Parece uma exportação parcial: "
                        "elas foram mantidas na fila. Para atualizar tudo, exporte a fila completa do SMSRio.")
    for f in ausentes:
        f.presente_ultima_importacao = False
        if f.data_saida is None and not parcial:
            f.data_saida = hoje
            f.motivo_saida = MOTIVO_AUSENTE
            db.add(m.FilaStatusHistorico(fila_id=f.id, status_anterior=f.status_origem, status_novo=MOTIVO_AUSENTE,
                                         data_alteracao=hoje, importacao_id=imp.id))
    if ausentes and not parcial:
        r.avisos.append(f"{len(ausentes)} solicitação(ões) não vieram nesta planilha (excluídas ou refeitas no SMSRio) "
                        "e saíram da fila.")
    if conflito:
        r.avisos.append(f"{len(conflito)} solicitação(ões) aparecem no SMSRio ao mesmo tempo em fila e encerradas (mesmo paciente, "
                        "procedimento, lado e data de entrada). Foram mantidas em fila até a correção no SMSRio.")
    if repetidas:
        r.avisos.append(f"{repetidas} linhas repetidas (mesmo paciente, procedimento, lado e data de entrada) foram contadas uma vez.")
    if sem_dados:
        r.avisos.append(f"{sem_dados} linhas sem procedimento, data de entrada ou identificação do paciente foram ignoradas.")
    return r


# ------------------------------------------------------------------ centro cirúrgico

LATERALIDADES = ("Não se aplica", "Direito", "Esquerdo", "Ambos")

# Ocupação do cirurgião (texto antes de " - " em "Cirurgioes") -> especialidade.
OCUPACAO_PADRAO = {
    "MEDICO OFTALMOLOGISTA": "OFTALMOLOGIA",
    "MEDICO UROLOGISTA": "UROLOGIA",
    "MEDICO GINECOLOGISTA E OBSTETRA": "GINECOLOGIA E OBSTETRÍCIA",
    "MEDICO EM ENDOSCOPIA": "ENDOSCOPIA",
    "MEDICO CANCEROLOGISTA CIRURGICO": "CIRURGIA ONCOLÓGICA",
    "MEDICO OTORRINOLARINGOLOGISTA": "OTORRINOLARINGOLOGIA",
    "MEDICO ORTOPEDISTA E TRAUMATOLOGISTA": "ORTOPEDIA",
    "MEDICO EM CIRURGIA VASCULAR": "CIRURGIA VASCULAR",
    "MEDICO DERMATOLOGISTA": "DERMATOLOGIA",
    "MEDICO CIRURGIAO GERAL": "CIRURGIA GERAL",
    "MEDICO CIRURGIAO CARDIOVASCULAR": "CIRURGIA CARDIOVASCULAR",
    "CIRURGIAO DENTISTA TRAUMATOLOGISTA BUCOMAXILOFACIAL": "BUCOMAXILOFACIAL",
    "MEDICO NEUROCIRURGIAO": "NEUROCIRURGIA",
    "MEDICO CIRURGIAO PEDIATRICO": "CIRURGIA PEDIÁTRICA",
    "MEDICO CIRURGIAO PLASTICO": "CIRURGIA PLÁSTICA",
    "MEDICO BRONCOESOFALOGISTA": "ENDOSCOPIA",
    "MEDICO CIRURGIAO TORACICO": "CIRURGIA TORÁCICA",
    "MEDICO CIRURGIAO DE CABECA E PESCOCO": "CIRURGIA DE CABEÇA E PESCOÇO",
    "MEDICO CLINICO": "CLÍNICA MÉDICA",
}


def separar_lateralidade(proc: str) -> tuple[str, str | None]:
    for lat in LATERALIDADES:
        suf = " - " + lat
        if norm(proc).endswith(norm(suf)):
            return proc[: -len(suf)].strip(), lat
    return proc, None


def importar_cirurgias(db: Session, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    df = com_cabecalho(bruto, ASSINATURAS[m.TipoImportacao.CIRURGIAS])
    r = Resultado(linhas_lidas=len(df))
    mapa = dict(OCUPACAO_PADRAO)
    mapa.update({norm(o.ocupacao): o.especialidade for o in db.scalars(select(m.OcupacaoEspecialidade))})
    # Complexidade e especialidade da fila, pelo CNS (solicitação mais recente).
    fila = {}
    for f in db.scalars(select(m.FilaCirurgica).order_by(m.FilaCirurgica.data_entrada)):
        if f.cns:
            fila[f.cns] = f

    linhas = []
    for _, row in df.iterrows():
        d = data(_col(row, "Data"))
        sala = texto(_col(row, "Sala"))
        if not d or not sala:
            r.ignoradas += 1
            continue
        proc_bruto = texto(_col(row, "Procedimentos")) or ""
        proc, lat = separar_lateralidade(proc_bruto)
        cirurgioes = texto(_col(row, "Cirurgioes"))
        ocup = norm(cirurgioes.split(" - ")[0]) if cirurgioes else None
        cns = codigo(_col(row, "Número CNS do Paciente", "CNS"))
        f = fila.get(cns) if cns else None
        obs = texto(_col(row, "Observacao"))
        pos = re.search(r"FILA\s*:\s*(\d+)", norm(obs)) if obs else None
        saida_d = data(_col(row, "Data Saída da Sala")) or d
        linhas.append(
            m.Cirurgia(
                data=d,
                sala=sala,
                tipo=texto(_col(row, "Tipo")),
                stand_by=sim_nao(_col(row, "Stand By")),
                status=(texto(_col(row, "Status")) or "Sem status").capitalize(),
                paciente=texto(_col(row, "Paciente")) or "",
                cns=cns,
                prontuario=codigo(_col(row, "Prontuario")),
                unidade_emergencia=texto(_col(row, "Unidade de Emergência")),
                cirurgioes=cirurgioes,
                ocupacao_cirurgiao=ocup,
                anestesistas=texto(_col(row, "Anestesistas")),
                procedimento=proc,
                lateralidade=lat,
                especialidade=mapa.get(ocup) if ocup else (f.especialidade if f else None),
                complexidade=f.complexidade if f else None,
                observacao=obs,
                posicao_fila=int(pos.group(1)) if pos else None,
                sem_fila="SEM FILA" in norm(obs),
                entrada_sala=combinar(d, _col(row, "Hora Entrada na Sala")),
                inicio_anestesia=data_hora(_col(row, "Inicio da Anestesia")),
                inicio_cirurgia=data_hora(_col(row, "Inicio da Cirurgia")),
                fim_cirurgia=data_hora(_col(row, "Fim da Cirurgia")),
                saida_sala=combinar(saida_d, _col(row, "Horario Saída da Sala")),
                justificativa_cancelamento=texto(_col(row, "Justificativa Cancelamento")),
                importacao_id=imp.id,
            )
        )
    if not linhas:
        raise ErroImportacao("Nenhuma cirurgia válida no arquivo.")
    ini, fim = min(c.data for c in linhas), max(c.data for c in linhas)
    # Sem ID na origem: substitui todo o período coberto pelo arquivo.
    res = db.execute(delete(m.Cirurgia).where(m.Cirurgia.data >= ini, m.Cirurgia.data <= fim))
    r.removidas = res.rowcount or 0
    db.add_all(linhas)
    r.inseridas = len(linhas)
    r.periodo_inicio, r.periodo_fim = ini, fim
    salas = set(db.scalars(select(m.SalaCirurgica.nome)))
    for nome in sorted({c.sala for c in linhas} - salas):
        db.add(m.SalaCirurgica(nome=nome, predio=nome.split(" ")[0] if " - " in nome else None))
    return r


# ------------------------------------------------------------------ leitos


def decompor_enfermaria(num: str) -> tuple[int | None, int | None, int | None]:
    """'241' -> (prédio 2, 4º andar, enfermaria 1)."""
    if num and re.fullmatch(r"\d{3}", num):
        return int(num[0]), int(num[1]), int(num[2])
    return None, None, None


def _obter_leito(db: Session, cache: dict, tipo: str, enf: str, leito: str, setor: str | None) -> m.Leito:
    k = (tipo, enf, leito)
    obj = cache.get(k)
    if obj is None:
        predio, andar, enf_n = decompor_enfermaria(enf)
        obj = m.Leito(tipo=tipo, enfermaria_num=enf, leito=leito, predio=predio, andar=andar,
                      enfermaria=enf_n, setor=setor, virtual=norm(setor).startswith("ZZZ"))
        db.add(obj)
        db.flush()
        cache[k] = obj
    elif setor and obj.setor != setor:
        obj.setor = setor
    obj.ativo = True
    return obj


# Colunas da relação de leitos da emergência, na ordem do SMSRio. Usadas para ler o arquivo "modificado"
# em que a equipe colou as macas da emergência embaixo da relação hospitalar, sem cabeçalho próprio.
COLUNAS_EMERGENCIA = [
    "NUM ENF", "MACA", "NOME SALA", "STATUS", "AIH GERADA PARA O PACIENTE", "NÚMERO DO CNS DO PACIENTE",
    "NOME PACIENTE", "SEXO", "DATA NASC", "IDADE", "DATA INTERN", "MOTIVO IMPEDIMENTO", "DATA IMPEDIMENTO",
    "CNS DE MACA RESERVADA", "NOME PACIENTE RESERVADO", "DATA SOL. RESERVA", "PREVISÃO INTERN. RESERVA",
    "DATA / HORA ACOMPANHAMENTO", "PRONTUÁRIO", "CODIGO SER", "CID 10", "OBSERVACAO", "MODO VENTILATÓRIO",
    "SITUACAO / MOTIVO PERMANENCIA", "SUPORTE RENAL", "BOMBA INFUSORA", "SUPORTE CIRUGICO", "SUPORTE ALIMENTAR",
    "GESTANTE", "INDUCAO AO PARTO", "ARBOVIROSE",
]


def separar_emergencia(bruto: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    """Relação hospitalar com as macas da emergência coladas embaixo (arquivo unificado pela equipe).

    A relação vem ordenada por enfermaria (120 ... 242). Quando o número da enfermaria volta a diminuir
    (ex.: 242 -> 111), começam as linhas da emergência, no layout de colunas da emergência.
    Devolve a parte hospitalar e uma tabela da emergência com título e cabeçalho próprios (ou None).
    """
    alvo = {norm(c) for c in ASSINATURAS[m.TipoImportacao.LEITOS_HOSPITALAR]}
    cab = next((i for i in range(min(15, len(bruto))) if alvo.issubset({norm(v) for v in bruto.iloc[i].tolist()})), None)
    if cab is None:
        return bruto, None
    anterior, corte = None, None
    for i in range(cab + 1, len(bruto)):
        enf = codigo(bruto.iloc[i, 0])
        if not enf or not enf.isdigit():
            continue
        n = int(enf)
        if anterior is not None and n < anterior:
            corte = i
            break
        anterior = n
    if corte is None:
        return bruto, None
    cauda = bruto.iloc[corte:]
    # Confere o layout: na emergência a 3ª coluna é a sala e a 12ª (MOTIVO IMPEDIMENTO) não traz datas de internação.
    if not cauda.iloc[:, 2].dropna().astype(str).str.upper().str.contains("SALA|OBSERVA|PARTO|EMERG").any():
        return bruto, None
    largura = bruto.shape[1]
    titulo = [bruto.iloc[i, 0] for i in range(cab)]
    linhas = [[t] + [None] * (largura - 1) for t in titulo]
    linhas.append((COLUNAS_EMERGENCIA + [None] * largura)[:largura])
    emerg = pd.concat([pd.DataFrame(linhas, columns=bruto.columns), cauda], ignore_index=True)
    return bruto.iloc[:corte].reset_index(drop=True), emerg


def importar_relacao_leitos(db: Session, bruto: pd.DataFrame, imp: m.Importacao, tipo: m.TipoImportacao) -> Resultado:
    emerg = tipo == m.TipoImportacao.LEITOS_EMERGENCIA
    df = com_cabecalho(bruto, ASSINATURAS[tipo])
    r = Resultado(linhas_lidas=len(df))
    tipo_leito = "emergencia" if emerg else "hospitalar"
    # O título do relatório traz o momento do censo ("RELAÇÃO DOS LEITOS ... EM 23/12/2026 08:01"):
    # com ele dá para importar arquivos antigos e montar a série diária.
    for i in range(min(5, len(bruto))):
        achado = re.search(r"EM\s+(\d{2}/\d{2}/\d{4})(?:\s+(\d{1,2}:\d{2}))?", str(bruto.iloc[i, 0]))
        if achado:
            imp.referencia = datetime.strptime(f"{achado.group(1)} {achado.group(2) or '00:00'}", "%d/%m/%Y %H:%M")
            break
    anteriores = db.scalars(select(m.Importacao).where(
        m.Importacao.tipo == tipo.value, m.Importacao.referencia == imp.referencia, m.Importacao.id != imp.id)).all()
    for ant in anteriores:  # o mesmo censo enviado de novo substitui o anterior
        r.removidas += db.query(m.CensoLeito).filter(m.CensoLeito.importacao_id == ant.id).delete()
        ant.status = "substituida"
    cache = {(x.tipo, x.enfermaria_num, x.leito): x for x in db.scalars(select(m.Leito).where(m.Leito.tipo == tipo_leito))}
    referencia = imp.referencia or imp.iniciado_em
    for _, row in df.iterrows():
        enf = codigo(_col(row, "NUM ENF"))
        leito = codigo(_col(row, "MACA" if emerg else "LEITO"))
        status = norm(_col(row, "STATUS"))
        if not enf or not leito or not status:
            r.ignoradas += 1
            continue
        setor = texto(_col(row, "NOME SALA" if emerg else "NOME ENFERMARIA"))
        obj = _obter_leito(db, cache, tipo_leito, enf, leito, setor)
        db.add(
            m.CensoLeito(
                importacao_id=imp.id,
                referencia=referencia,
                leito_id=obj.id,
                status=status,
                cns=codigo(_col(row, "NÚMERO DO CNS DO PACIENTE")),
                prontuario=codigo(_col(row, "PRONTUÁRIO")),
                paciente=texto(_col(row, "NOME PACIENTE")),
                sexo=texto(_col(row, "SEXO")),
                data_nascimento=data(_col(row, "DATA NASC")),
                aih=codigo(_col(row, "AIH GERADA PARA O PACIENTE")),
                data_internacao=data_hora(_col(row, "DATA INTERN")),
                data_internacao_leito=data_hora(_col(row, "DATA INTERN LEITO")) or data_hora(_col(row, "DATA INTERN")),
                cid=texto(_col(row, "CID 10")),
                codigo_ser=codigo(_col(row, "CÓDIGO SER", "CODIGO SER")),
                motivo_impedimento=texto(_col(row, "MOTIVO IMPEDIMENTO")),
                data_impedimento=data_hora(_col(row, "DATA IMPEDIMENTO")),
                reserva_paciente=texto(_col(row, "NOME PACIENTE RESERVADO")),
                reserva_solicitada_em=data_hora(_col(row, "DATA SOL. RESERVA")),
                reserva_previsao=data_hora(_col(row, "PREVISÃO INTERN. RESERVA")),
                situacao_permanencia=texto(_col(row, "SITUAÇÃO / MOTIVO PERMANÊNCIA", "SITUACAO / MOTIVO PERMANENCIA")),
                modo_ventilatorio=texto(_col(row, "MODO VENTILATÓRIO")),
                longa_permanencia=sim_nao(_col(row, "LONGA PERMANÊNCIA")),
                cronico=sim_nao(_col(row, "CRÔNICO")),
            )
        )
        r.inseridas += 1
    r.periodo_inicio = r.periodo_fim = referencia.date()
    return r


def importar_impedimentos(db: Session, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    """Histórico de impedimentos (SMSRio): cada linha é um bloqueio com início e, se houver, liberação."""
    df = com_cabecalho(bruto, ASSINATURAS[m.TipoImportacao.IMPEDIMENTOS])
    r = Resultado(linhas_lidas=len(df))
    existentes = {x.chave: x for x in db.scalars(select(m.ImpedimentoLeito))}
    datas = []
    for _, row in df.iterrows():
        enf = codigo(_col(row, "Cod Enfermaria"))
        leito = codigo(_col(row, "Leito"))
        inicio = data(_col(row, "Data Impedimento"))
        if not (enf and leito and inicio):
            r.ignoradas += 1
            continue
        leito = leito.lstrip("0") or "0"
        motivo = texto(_col(row, "Motivo Impedimento"))
        chave = f"{enf}|{leito}|{inicio.isoformat()}|{norm(motivo)}"[:120]
        valores = dict(
            enfermaria_num=enf, leito=leito, setor=texto(_col(row, "Nome Enfermaria Atual")),
            tipo_clinico=texto(_col(row, "Tipo Clínico", "Tipo Clinico")), data_impedimento=inicio, motivo=motivo,
            data_liberacao=data(_col(row, "Data Liberação", "Data Liberacao")),
            motivo_liberacao=texto(_col(row, "Motivo Liberação", "Motivo Liberacao")), importacao_id=imp.id,
        )
        datas.append(inicio)
        obj = existentes.get(chave)
        if obj:
            for k, v in valores.items():
                setattr(obj, k, v)
            r.atualizadas += 1
        else:
            obj = m.ImpedimentoLeito(chave=chave, **valores)
            db.add(obj)
            existentes[chave] = obj
            r.inseridas += 1
    if datas:
        r.periodo_inicio, r.periodo_fim = min(datas), max(datas)
    return r


def importar_movimentacao(db: Session, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    df = com_cabecalho(bruto, ASSINATURAS[m.TipoImportacao.MOVIMENTACAO])
    r = Resultado(linhas_lidas=len(df))
    existentes = {p.chave: p for p in db.scalars(select(m.PassagemLeito))}
    datas = []
    for _, row in df.iterrows():
        enf = codigo(_col(row, "Enfermaria"))
        leito = codigo(_col(row, "Leito"))
        entrada = data_hora(_col(row, "Data/Hora da Internação"))
        cns = codigo(_col(row, "CNS do Paciente Internado"))
        nome = texto(_col(row, "Nome")) or ""
        if not (enf and leito and entrada):
            r.ignoradas += 1
            continue
        chave = f"{cns or norm(nome)}|{enf}|{leito}|{entrada:%Y%m%d%H%M}"
        valores = dict(
            cns=cns, paciente=nome, grupo=texto(_col(row, "Grupo")),
            tipo_clinico=texto(_col(row, "Tipo Cínico", "Tipo Clínico")), enfermaria_num=enf, leito=leito,
            entrada=entrada, saida=data_hora(_col(row, "Data/Hora Alta")),
            transferencia_interna=sim_nao(_col(row, "Transf. Interna")), importacao_id=imp.id,
        )
        datas.append(entrada.date())
        atual = existentes.get(chave)
        if atual is None:
            atual = m.PassagemLeito(chave=chave, **valores)
            db.add(atual)
            existentes[chave] = atual
            r.inseridas += 1
        else:
            for k, v in valores.items():
                setattr(atual, k, v)
            r.atualizadas += 1
    if datas:
        r.periodo_inicio, r.periodo_fim = min(datas), max(datas)
    return r


# ------------------------------------------------------------------ internações (e-SUS Report)

GRUPOS_ALTA = [
    ("OBITO", "obito"),
    ("EVASAO", "evasao"),
    ("TRANSFERID", "transferencia"),
    ("ALTA", "alta"),
    ("PARTO", "alta"),
]


def grupo_alta(tipo: str | None) -> str | None:
    if not tipo:
        return None
    s = norm(tipo)
    for chave, grupo in GRUPOS_ALTA:
        if chave in s:
            return grupo
    return "outros"


def horas(tempo: str | None) -> int | None:
    """'5d 22h' -> 142."""
    if not tempo:
        return None
    d = re.search(r"(\d+)\s*d", tempo)
    h = re.search(r"(\d+)\s*h", tempo)
    if not d and not h:
        return None
    return (int(d.group(1)) if d else 0) * 24 + (int(h.group(1)) if h else 0)


def importar_internacoes(db: Session, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    df = com_cabecalho(bruto, ASSINATURAS[m.TipoImportacao.INTERNACOES])
    r = Resultado(linhas_lidas=len(df))
    existentes = {i.registro: i for i in db.scalars(select(m.Internacao))}
    emergencia = {
        (x.enfermaria_num, x.leito.lstrip("0"))
        for x in db.scalars(select(m.Leito).where(m.Leito.tipo == "emergencia"))
    }
    datas = []
    for _, row in df.iterrows():
        reg = codigo(_col(row, "REGISTRO_(AIH/BE)"))
        di = data(_col(row, "DATA_INTERNACAO"))
        if not reg or not di:
            r.ignoradas += 1
            continue
        unidade = texto(_col(row, "UNIDADE"))
        leito_cod = texto(_col(row, "LEITO"))
        enf, _, lei = re.sub(r"[\s.]+", ".", (leito_cod or "").strip()).partition(".")
        proc = texto(_col(row, "PROCEDIMENTO"))
        proc_cod, proc_nome = (None, proc)
        if proc and " - " in proc:
            proc_cod, proc_nome = proc.split(" - ", 1)
        tipo_alta = texto(_col(row, "TIPO_DE_ALTA"))
        valores = dict(
            data_internacao=di, especialidade=texto(_col(row, "ESPECIALIDADE")), unidade=unidade,
            enfermaria=texto(_col(row, "ENFERMARIA")), leito_codigo=leito_cod,
            leito_virtual=norm(unidade).startswith("ZZZ"),
            emergencia=(enf, lei.lstrip("0")) in emergencia or "REFERENCIADA" in norm(unidade),
            prontuario=codigo(_col(row, "PRONTUARIO")), paciente=texto(_col(row, "NOME")) or "",
            idade_anos=inteiro(_col(row, "IDADE_ANOS")), sexo=texto(_col(row, "SEXO")),
            cid_internacao=texto(_col(row, "CID_INTERNACAO")),
            cid_internacao_descricao=texto(_col(row, "CID_DESCRICAO")),
            procedimento_cod=proc_cod, procedimento=proc_nome,
            data_alta=data(_col(row, "DATA_ALTA")), tipo_alta=tipo_alta, grupo_alta=grupo_alta(tipo_alta),
            cid_alta=texto(_col(row, "CID_ALTA")), tempo_internacao_horas=horas(texto(_col(row, "TEMPO_INTERNACAO"))),
            data_obito=data(_col(row, "DATA_OBITO")), medico_assistente=texto(_col(row, "MEDICO_ASSISTENTE")),
            importacao_id=imp.id,
        )
        datas.append(di)
        atual = existentes.get(reg)
        if atual is None:
            atual = m.Internacao(registro=reg, **valores)
            db.add(atual)
            existentes[reg] = atual
            r.inseridas += 1
        else:
            for k, v in valores.items():
                setattr(atual, k, v)
            r.atualizadas += 1
    if datas:
        r.periodo_inicio, r.periodo_fim = min(datas), max(datas)
    return r


def executar(db: Session, tipo: m.TipoImportacao, bruto: pd.DataFrame, imp: m.Importacao) -> Resultado:
    if tipo == m.TipoImportacao.FILA:
        return importar_fila(db, bruto, imp)
    if tipo == m.TipoImportacao.CIRURGIAS:
        return importar_cirurgias(db, bruto, imp)
    if tipo in (m.TipoImportacao.LEITOS_HOSPITALAR, m.TipoImportacao.LEITOS_EMERGENCIA):
        return importar_relacao_leitos(db, bruto, imp, tipo)
    if tipo == m.TipoImportacao.MOVIMENTACAO:
        return importar_movimentacao(db, bruto, imp)
    if tipo == m.TipoImportacao.INTERNACOES:
        return importar_internacoes(db, bruto, imp)
    if tipo == m.TipoImportacao.IMPEDIMENTOS:
        return importar_impedimentos(db, bruto, imp)
    raise ErroImportacao(f"Tipo de importação desconhecido: {tipo}")


__all__ = ["detectar_tipo", "executar", "separar_emergencia", "classificar_status_fila", "grupo_alta", "horas", "datetime"]
