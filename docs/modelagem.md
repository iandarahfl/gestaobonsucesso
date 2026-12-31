# Modelagem

Migração inicial: `backend/alembic/versions/0001_estrutura_inicial.py`. Modelos: `backend/app/models.py`.

## Acesso e controle
- **usuarios**: nome, e-mail, senha (bcrypt), perfil, ativo.
- **auditoria**: quem, quando, ação, alvo, IP.
- **importacoes**: tipo de relatório, arquivo, hash SHA-256, período de referência, linhas inseridas/atualizadas/ignoradas, usuário.

## Fila Cirúrgica
- **fila_cirurgica**: uma linha por paciente + procedimento + data de entrada + lateralidade (`chave` única; olho direito e esquerdo são duas solicitações). Situação calculada (`em_fila`, `melhora_clinica`, `encerrado`) a partir do status do SMSRio, motivo de saída, prioridade, judicialização, complexidade, `presente_ultima_importacao`. `melhora_clinica` não conta como fila (nem no SAPC): é acompanhada na aba Melhora clínica, com prazo de 180 dias a partir da última alteração de status.
- **fila_status_historico**: cada mudança de status vista entre importações.
- **fila_observacoes**: anotações da chefia/atualização sobre o paciente.

## Centro Cirúrgico
- **salas_cirurgicas**: salas vistas nos relatórios.
- **salas_grade**: minutos disponíveis por sala e dia da semana, com vigência. *Pendente de fonte.*
- **ocupacao_especialidade**: de/para da ocupação do cirurgião para a especialidade (o relatório não traz especialidade).
- **cirurgias**: uma linha por cirurgia. Como não há ID no SMSRio, a importação apaga e regrava o período exportado. Complexidade vem da fila pelo CNS; observação `FILA: n` liga à fila.

Regras: suspensa = status `Cancelada`; atraso da primeira cirurgia eletiva medido a partir das 07:00; 30 min de preparo entre cirurgias; porte pela duração em sala.

## Gestão de Leitos
- **leitos**: cadastro (tipo hospitalar/emergência, enfermaria de 3 dígitos decomposta em prédio, andar e enfermaria, leito, nome do setor, virtual).
- **censo_leitos**: foto de cada leito em cada importação da relação de leitos (status, paciente, impedimento, reserva, dias internado).
- **passagens_leito**: histórico de movimentação (entrada e saída por leito, transferência interna).
- **internacoes**: relatório do e-SUS por AIH/BE, com tipo e grupo de alta, óbito, especialidade, CID, procedimento, `leito_virtual` (unidade `ZZZ`) e `emergencia`.

Indicadores: ocupação = ocupados ÷ operacionais (instalados − impedidos); saídas, tempo médio de permanência, giro e taxa de óbito vêm do e-SUS; leitos virtuais e emergência aparecem separados.
