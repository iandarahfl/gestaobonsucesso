# Gestão HGB

*Gestão hospitalar integrada, do acesso à alta.*

Sistema de gestão do **Hospital Geral de Bonsucesso (HGB/GHC)**. Módulos atuais: **Fila Cirúrgica**, **Centro Cirúrgico** e **Gestão de Leitos**; outros serão adicionados.
Os dados vêm dos relatórios exportados do SMSRio e do e-SUS Report, importados pela própria interface.

![Banner](frontend/public/marca/banner.png)

## Stack

| Parte | Tecnologia |
|---|---|
| API | Python 3.12, FastAPI, SQLAlchemy 2, Alembic |
| Banco | PostgreSQL 16 |
| Importação | pandas, xlrd (`.xls` binário), lxml (`.xls` em HTML), CSV do e-SUS |
| Interface | React 19, Vite, TypeScript, Recharts |
| Implantação | Docker Compose (pensado para VPS com Easypanel) |

```
backend/    API, modelos, importadores, migrações e testes
frontend/   interface web e identidade visual (public/marca)
docs/       modelagem e regras de importação
```

## Rodar com Docker

```bash
cp .env.example .env      # troque senhas e SECRET_KEY
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

A interface fica em `http://localhost:8080` e a documentação da API em `/api/docs`.
Na primeira subida é criado o superadmin definido em `ADMIN_EMAIL` / `ADMIN_PASSWORD`; troque a senha no primeiro acesso.

### Easypanel

Há dois jeitos. O mais simples é o **A**.

**A. App com o Dockerfile da raiz + Postgres do Easypanel**

1. No projeto, crie um serviço **Postgres** (anote host, usuário, senha e banco que ele mostrar).
2. Crie um serviço **App**. Em **Source**, escolha GitHub, repositório `iandarahfl/gestaobonsucesso`, branch `claude/project-thread-gs483a`. Em **Build**, escolha **Dockerfile** (arquivo `Dockerfile`, na raiz).
3. Em **Environment**:
   ```
   DATABASE_URL=postgresql+psycopg://USUARIO:SENHA@HOST_INTERNO:5432/BANCO
   SECRET_KEY=texto-aleatorio-com-mais-de-32-caracteres
   ADMIN_EMAIL=...
   ADMIN_PASSWORD=...
   CORS_ORIGINS=https://seu-endereco
   ```
4. Em **Domains**, porta `8000`. Clique em **Deploy**.

**B. Compose (banco, API e nginx em três contêineres)**


1. Crie um projeto e adicione um serviço **Compose**.
2. Em **Source**, escolha GitHub, repositório `iandarahfl/gestaobonsucesso`, branch `claude/project-thread-gs483a` e arquivo `docker-compose.yml`.
3. Em **Environment**, cole as variáveis do `.env.example` com valores reais (não versionar o `.env`).
4. Clique em **Deploy**. A primeira subida cria as tabelas e o superadmin.
5. Em **Domains**, aponte o domínio (ou o domínio provisório do Easypanel) para o serviço `web`, porta `80`, com HTTPS.
6. Agende backup diário do volume `dados_db`.

## Desenvolvimento local

```bash
# API
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
export DATABASE_URL=postgresql+psycopg://hgb:hgb@localhost:5432/hgb SECRET_KEY=dev-chave-com-mais-de-32-caracteres
export ADMIN_EMAIL=admin@exemplo.com ADMIN_PASSWORD=admin12345
alembic upgrade head
uvicorn app.main:app --reload

# testes (usam SQLite em memória e arquivos fictícios)
pytest -q

# Interface
cd ../frontend
npm install
npm run dev     # http://localhost:5173, com proxy de /api para :8000
```

## Rotina diária de importação

Na tela **Importações**, arraste um ou mais arquivos. O tipo de relatório é reconhecido pelo cabeçalho.

| Relatório | Origem | Como atualiza |
|---|---|---|
| Fila cirúrgica (`exportacao.xls`) | SMSRio | Atualiza por CNS + procedimento + data de entrada + lateralidade; quem some da exportação é marcado como fora da fila |
| Salas cirúrgicas (`ExtracaoPeriodoSalasCirurgicas`) | SMSRio | Substitui o período exportado |
| Relação de leitos hospitalares e da emergência (`RelacaoLeitos`) | SMSRio | Foto do momento: cada importação vira um censo. Importe sempre no mesmo horário |
| Histórico de movimentação (máx. 7 dias) | SMSRio | Atualiza por paciente + leito + entrada |
| Relatório de internação | e-SUS Report | Atualiza por AIH/BE. Exporte uma janela larga (ex.: últimos 60 dias) |

Unidades `ZZZ` do e-SUS são leitos virtuais: ficam fora da capacidade e da ocupação, mas contam nas internações e saídas.

## Perfis

| Perfil | Acesso |
|---|---|
| Superadmin | Tudo, incluindo usuários |
| Chefia do NIR | Painéis, importações e observações na fila |
| Atualização | Painéis e importações |
| Analista | Painéis (leitura) |
| Direção | Painéis com nomes abreviados e sem CNS/prontuário |

## LGPD

- Só são gravadas as colunas necessárias aos painéis (sem endereço completo, sem CPF de médicos).
- Logins, importações, observações, mudanças de usuários e aberturas de fichas da fila ficam registrados na tabela `auditoria`.
- Direção vê dados agregados e nomes mascarados.
- Os arquivos exportados nunca devem ser versionados (o `.gitignore` bloqueia `.xls`, `.xlsx` e `.csv`).
- Site marcado como `noindex`; use sempre HTTPS.

## Pendências

- **Grade de horários das salas cirúrgicas**: a tabela `salas_grade` já existe, mas falta a fonte. Sem ela a taxa de utilização aparece como “—”.
- **Integração com Apps Script** do sistema de referência: a definir.
- **Marca**: logo e banner em `frontend/public/marca` são uma identidade própria do painel, não os logotipos oficiais do HGB, GHC ou Ministério da Saúde. Se a comunicação do hospital fornecer as marcas oficiais, basta substituir os arquivos.
- **Foto do login**: coloque a foto da entrada do hospital em `frontend/public/marca/fundo-login.jpg` (horizontal, mín. 1600 px de largura). Ela aparece sob uma camada verde; sem ela, aparece a ilustração.

## Paleta

| Uso | Cor |
|---|---|
| Primária | `#3D5950` |
| Barra lateral / escuro | `#2B403A` |
| Primária (hover) | `#4F7266` |
| Destaque sálvia | `#6F9A87` / claro `#E7EFEB` |
| Fundo / borda | `#F4F6F5` / `#DBE3DF` |
| Texto / secundário | `#1F2D29` / `#5E6E69` |
| OK / alerta / perigo / informação | `#2F7D55` / `#A8741F` / `#B0453A` / `#3F6A86` |
| Séries dos gráficos | `#3D5950` `#8DB3A3` `#C79A4B` `#B0453A` `#4F6F8F` `#7B6A9E` |
