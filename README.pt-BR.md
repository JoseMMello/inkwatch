<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo.svg" alt="inkwatch" width="360">
  </picture>
</p>

<p align="center"><b>inkwatch — veja o que o seu agente de código fez e confira se fez certo.</b><br>
Um painel local e ao vivo para o Claude Code: o plano comparado com o que aconteceu de verdade, as referências de skill
que ele pulou, por onde passou no mapa do seu sistema, cada arquivo e comando, com diff.</p>

<p align="center">
  <a href="LICENSE"><img alt="Licença: MIT" src="https://img.shields.io/badge/license-MIT-f7dc55?style=flat-square"></a>
  <img alt="Node >= 18" src="https://img.shields.io/badge/node-%3E%3D18-9bd486?style=flat-square">
  <img alt="Versão 0.1.0" src="https://img.shields.io/badge/version-0.1.0-a5cbf0?style=flat-square">
  <img alt="Feito para o Claude Code" src="https://img.shields.io/badge/made%20for-Claude%20Code-f6b25e?style=flat-square">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-no%20cloud-cbb6ec?style=flat-square">
  <img alt="i18n: en, pt-BR" src="https://img.shields.io/badge/i18n-en%20%C2%B7%20pt--BR-f4adc4?style=flat-square">
  <a href="CONTRIBUTING.md"><img alt="PRs bem-vindos" src="https://img.shields.io/badge/PRs-welcome-24222c?style=flat-square"></a>
</p>

<p align="center"><a href="README.md">Read in English</a></p>

<p align="center"><img src="docs/demo.gif" alt="Painel ao vivo do inkwatch: o agente planeja, edita arquivos, um teste falha e é corrigido, a lista de tarefas avança e um arquivo novo abre como diff" width="900"></p>

**Conteúdo:** [Primeiros passos (5 minutos)](#primeiros-passos-5-minutos) · [Funcionalidades](#funcionalidades) · [Como funciona](#como-funciona) · [Responder pedidos de permissão](#responder-pedidos-de-permissão-pelo-painel) · [Ver de outra máquina (Tailscale)](#ver-de-outra-máquina-tailscale) · [Formato do mapa do sistema](#formato-do-mapa-do-sistema) · [Privacidade e segurança](#privacidade-e-segurança) · [Observações e limites](#observações-e-limites) · [Desinstalar](#desinstalar) · [Projetos parecidos](#projetos-parecidos) · [Licença](#licença)

## Primeiros passos (5 minutos)

Você vai digitar alguns comandos no **terminal**, a janela onde se digitam comandos em vez de clicar.
No Mac: aperte <kbd>Cmd</kbd> + <kbd>Espaço</kbd>, digite `Terminal` e aperte <kbd>Enter</kbd>.

**1. Confira se você tem o necessário.** O inkwatch precisa do **Node.js 18 ou mais novo** e do **Claude Code**. Digite:

```bash
node -v
```

Você deve ver algo como `v20.11.0` (qualquer número a partir de 18). Se aparecer "command not found", instale o Node em [nodejs.org](https://nodejs.org) e tente de novo.

**2. Baixe o inkwatch.** Clique no botão verde **Code** desta página → **Download ZIP** e descompacte, ou digite:

```bash
git clone https://github.com/JoseMMello/inkwatch.git
cd inkwatch
```

Você deve ver uma pasta nova `inkwatch`, e o terminal agora está dentro dela. (Se usou o ZIP, digite `cd `, arraste a pasta descompactada para o terminal e aperte <kbd>Enter</kbd>.)

**3. Instale o anotador em um projeto.** O inkwatch adiciona um **hook**: um pequeno anotador que escreve cada coisa que o agente faz. Escolha a pasta de um projeto que você usa com o Claude Code (aqui `~/projects/my-app`) e digite:

```bash
./install.sh --project ~/projects/my-app
```

Você deve ver `Hook copiado para …/.inkwatch/hook.mjs`, uma lista de linhas começando com `+` e `Pronto.` (as mensagens saem em português quando o seu sistema está em português). Nada mais muda no projeto; suas configurações ficam como estão (antes é feito um backup).

**4. Ligue o painel.**

```bash
node server.mjs
```

Você deve ver `inkwatch em http://127.0.0.1:4777`. Deixe essa janela aberta: fechar desliga o painel.

**5. Abra a página.** Abra o navegador em **http://127.0.0.1:4777**. Você deve ver o painel vazio, esperando:

<img src="docs/screenshots/tutorial-empty.png" alt="O painel vazio dizendo que espera o Claude" width="700">

**6. Use o Claude Code normalmente.** Abra uma sessão **nova** do Claude Code nesse projeto (no terminal, `cd ~/projects/my-app` e depois `claude`, ou um chat novo no VS Code) e peça qualquer coisa, por exemplo *"explique o que este projeto faz"*.

**7. Veja aparecer.** A página se preenche sozinha: o que você pediu, a tarefa atual, cada arquivo lido ou alterado, cada comando. A sessão aparece no topo; com **seguir a ativa** ligado, o painel pula para a mais recente:

<img src="docs/screenshots/tutorial-session.png" alt="O seletor de sessão no topo da página" width="700">

Clique em qualquer arquivo para ver o conteúdo, ou o **diff** (o que mudou) se o agente o editou:

<img src="docs/screenshots/tutorial-file.png" alt="Clicar num arquivo abre o diff ao lado da linha do tempo" width="700">

A interface fica em português sozinha quando o navegador está em português; dá para trocar no seletor de idioma do topo:

<img src="docs/screenshots/live-pt-BR.png" alt="Painel em português" width="700">

**8. Pare ou remova.** Para parar o painel, volte à janela dele e aperte <kbd>Ctrl</kbd> + <kbd>C</kbd>. Para tirar o anotador do projeto:

```bash
./uninstall.sh --project ~/projects/my-app
```

Você deve ver `Removido de …/settings.local.json`. Para usar o inkwatch em **todos** os projetos, rode `./install.sh` sem pasta.

> **Deu algo errado?**
> - **Minha sessão não aparece.** Os hooks só carregam quando a sessão começa: feche o Claude Code e abra uma sessão **nova** nesse projeto.
> - **A lista de tarefas fica vazia.** Nos modelos mais novos a ferramenta de tarefas só funciona se for ligada: abra o Claude Code com `CLAUDE_CODE_ENABLE_TODO_TOOLS=1 claude`.
> - **A página não abre.** O painel está ligado? A janela dele tem que continuar aberta mostrando `inkwatch em http://127.0.0.1:4777`.
> - **"A porta 4777 já está em uso".** Ligue em outra porta: `node server.mjs --port 4800` e abra http://127.0.0.1:4800.

## Funcionalidades

<table>
<tr>
<td width="50%" valign="top">
<h3>Card "Agora" e linha do tempo ao vivo</h3>
O que você pediu, a tarefa atual com o progresso, a última ação e cada passo com o seu <b>por quê</b>: a frase que o agente escreveu logo antes de agir (lida do transcript).
<br><br><img src="docs/screenshots/live.png" alt="Card Agora e linha do tempo com os por quês">
</td>
<td width="50%" valign="top">
<h3>Arquivos, conteúdo e diff</h3>
Uma árvore com cada arquivo lido, criado ou editado. Clique para ver o conteúdo (Markdown renderizado, as linhas lidas destacadas) ou o diff do git.
<br><br><img src="docs/screenshots/diff.png" alt="Árvore de arquivos e um diff">
</td>
</tr>
<tr>
<td valign="top">
<h3>Plano × execução</h3>
Quando o agente apresenta um plano, você vê o texto, se aprovou, e quais arquivos e comandos citados foram mesmo tocados ou rodados, além das edições fora do plano.
<br><br><img src="docs/screenshots/plan.png" alt="Card do plano com plano × execução">
</td>
<td valign="top">
<h3>Referências de skill que ele pulou</h3>
Leituras dentro da pasta de uma skill ganham etiqueta; arquivos que a skill cita também; e se uma referência citada nunca foi aberta, aparece um aviso.
<br><br><img src="docs/screenshots/skill-references.png" alt="Etiquetas de referência de skill e o aviso de não aberto">
</td>
</tr>
<tr>
<td valign="top">
<h3>Mapa do sistema com o caminho do agente</h3>
Descreva os serviços num <code>system-map.json</code> e veja por quais o agente passou, em ordem, e o possível drift entre o mapa e o disco.
<br><br><img src="docs/screenshots/map.png" alt="Mapa do sistema com o caminho da sessão">
</td>
<td valign="top">
<h3>Setup: skills, memória, hooks</h3>
Skills do projeto e do usuário (pra que servem, quantas vezes foram usadas), CLAUDE.md/AGENTS.md, subagentes e hooks, mais skills iniciais criadas com um clique (sempre mostrando antes o caminho exato).
<br><br><img src="docs/screenshots/setup.png" alt="Aba Setup com as skills iniciais">
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Contexto e handovers</h3>
Quão cheia está a conversa (com o pico e um gráfico ao longo da sessão), cada compactação com o resumo que substituiu a conversa, e cada handover para um subagente: o que foi enviado, o que voltou, quão cheios estavam quem enviou e o agente, e um aviso quando o agente compactou o próprio contexto ou terminou sem relatório.
<br><br><img src="docs/screenshots/context.png" alt="Aba Contexto: ocupação, uma compactação com o resumo e um handover para um subagente" width="760">
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Sessões, colunas de tarefas, agentes e pedidos de permissão</h3>
A aba <b>quadro</b> lista todas as sessões na lateral (estado e progresso das tarefas), mostra a lista de tarefas em três colunas (Pendente, Em andamento, Concluída) com os cartões mudando de coluna enquanto o agente trabalha, e lista os subagentes da sessão com o que cada um está fazendo agora. Iniciado com <code>--answer</code>, mostra também cada pedido de permissão com <b>Permitir</b> e <b>Negar</b> (veja <a href="#responder-pedidos-de-permissão-pelo-painel">abaixo</a>).
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Claro, escuro e no seu idioma</h3>
Segue o tema do sistema (ou escolha um), funciona no celular e fala inglês ou português do Brasil (detectado sozinho, troca no topo). Sem CDN, fontes empacotadas, sem dependências.
<br><br><img src="docs/screenshots/live-dark.png" alt="Tema escuro com um diff aberto" width="760">
</td>
</tr>
</table>

## Como funciona

```
Claude Code ──hook──▶ hook.mjs ──uma linha JSON por evento──▶ ~/.inkwatch/events.jsonl
                                                                    │ (tail)
                  navegador ◀──SSE (eventos ao vivo)── server.mjs ◀─┘
                            ◀──/diff /file /api/*── (lê git e arquivos do projeto sob demanda)
```

1. O `install.sh` registra o `hook.mjs` nos eventos de hook do Claude Code (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Notification`, `Stop`, `SubagentStart`, `SubagentStop`, `SessionEnd`). Ele **junta** as entradas no arquivo de configuração, nunca o substitui, e faz backup.
2. A cada evento o hook acrescenta uma linha compacta em `events.jsonl` (uns 30 ms, quase tudo o tempo de subir o Node). Nunca escreve no stdout, nunca falha, sempre sai com 0: não atrapalha o agente.
3. O `server.mjs` (Node, sem dependências) acompanha o arquivo e manda para a página por **Server-Sent Events**. Diffs, conteúdo de arquivos, os "por quês", referências de skill, plano × execução e o mapa são calculados sob demanda.

Opções: `node server.mjs --help` (`--port`, `--host`, `--allow-frame`, `--alias`, `--context-window`, `--answer`). As variáveis de ambiente usam o prefixo `INKWATCH_` (`INKWATCH_PORT`, `INKWATCH_HOME`…); os nomes antigos `AGENT_WATCH_` continuam valendo. A pasta de dados é `~/.inkwatch` (uma `~/.agent-watch` de versões anteriores é reaproveitada). As mensagens do terminal saem em inglês, ou em português quando o `LANG` começa com `pt`.

<details>
<summary><b>Usar com o plan mode, passo a passo</b></summary>

1. Deixe o painel aberto ao lado do editor.
2. Comece em plan mode (<kbd>Shift</kbd>+<kbd>Tab</kbd> até "plan"): o agente só lê e propõe; o card Agora mostra **modo plano** e cada leitura vem com o seu *por quê*.
3. Quando ele apresentar o plano, o card **Plano** mostra o texto; confira em **Arquivos** o que ele leu antes.
4. Aprove e acompanhe: o card passa a "aprovado às…", cada edição aparece na hora e *plano × execução* vai marcando o que foi tocado. Clique no arquivo para revisar o diff.
5. Se algo sair do plano (um arquivo em "editados fora do plano", um comando vermelho), interrompa (<kbd>Esc</kbd>) e corrija o rumo.

No `claude -p` (headless) o `ExitPlanMode` não é oferecido ao modelo, então não há card Plano; pelo Agent SDK funciona normalmente.
</details>

## Responder pedidos de permissão pelo painel

Desligado por padrão. Do jeito que vem, o hook só anota: nunca escreve no stdout e não consegue mudar o que o agente faz.

```bash
node server.mjs --answer        # ou INKWATCH_ANSWER=1
```

Com `--answer`, quando o Claude Code vai pedir sua permissão, o pedido aparece no topo da aba quadro com a ferramenta, o comando (ou arquivo) e **Permitir** / **Negar**, e a sessão fica destacada na lista lateral.

- **A primeira resposta vale.** Responda no painel ou no terminal, o que estiver mais à mão. Se ninguém responder em 5 minutos, o painel desiste e o pedido segue no terminal.
- **Só desta máquina.** Só um navegador na mesma máquina, aberto em `127.0.0.1`, consegue responder. Quem vê pelo Tailscale enxerga o pedido em modo leitura.
- **Sem ninguém olhando, ninguém espera.** Sem painel aberto nesta máquina, o hook retorna na hora.
- **Não vale para perguntas e planos.** `AskUserQuestion` e a aprovação de plano pedem mais que sim ou não, então ficam no terminal.
- Enquanto roda, o servidor mantém `~/.inkwatch/answer.json` (endereço e um segredo por execução, legível só por você) para o hook encontrá-lo; o arquivo é removido ao sair.
- Precisa da entrada `PermissionRequest` do hook: se você instalou o inkwatch antes desta funcionalidade, rode `./install.sh` de novo. Como em toda mudança de hook, vale para sessões novas.

## Ver de outra máquina (Tailscale)

Acompanhe uma sessão do notebook a partir de outro aparelho da sua própria rede [Tailscale](https://tailscale.com). O log e os arquivos **continuam na máquina onde o agente roda**: o outro aparelho só exibe a página.

```bash
scripts/start-remote.sh                            # escuta só no IP do Tailscale desta máquina
# ele imprime uma URL como http://100.x.y.z:4777/?k=… : abra no outro aparelho
scripts/start-remote.sh https://dashboard.example  # deixa também esta origem embutir o painel num iframe
scripts/launchagent.sh install                     # opcional (macOS): subir a cada login
scripts/launchagent.sh url                         # mostra a URL de novo
```

Ou na mão: `node server.mjs --host "$(tailscale ip -4)" [--allow-frame https://dashboard.example]`.

Segurança:
- Fora do loopback **toda** requisição (página, SSE, diffs, conteúdo, setup, escritas, até as fontes) exige a chave de `~/.inkwatch/access-key` (criada na primeira vez, permissão 0600), comparada em tempo constante. Sem ela: 401, sem dados.
- A chave vai na URL (`?k=`). Numa visita direta vira um cookie HttpOnly e some da barra de endereço; dentro de um iframe a página a manda em cada pedido. `Referrer-Policy: no-referrer` impede que vaze em links. Trate a URL como senha; troque com `rm ~/.inkwatch/access-key` e reiniciando.
- Escuta **só** no IP do Tailscale. `--host 0.0.0.0` é recusado (a não ser com `--allow-all-interfaces`, não recomendado). O cabeçalho `Host` é conferido contra DNS rebinding.
- **Nenhuma página pode embutir o painel** (`X-Frame-Options: DENY`, `frame-ancestors 'none'`) a não ser que você passe uma origem com `--allow-frame`; aí só ela pode.

## Formato do mapa do sistema

Ponha um `system-map.json` na raiz do projeto (ou até duas pastas acima, para uma pasta com vários repositórios). Um exemplo completo está em [`examples/demo-shop`](examples/demo-shop/system-map.json).

```json
{
  "name": "demo-shop",
  "services": [
    { "id": "web", "name": "Storefront", "path": "web/", "kind": "frontend",
      "description": "o que faz", "contract": "api/openapi.yaml",
      "agents_md": "web/AGENTS.md", "owner": "time da loja" }
  ],
  "links": [
    { "from": "web", "to": "api", "type": "http", "label": "POST /orders" }
  ]
}
```

<details>
<summary><b>Referência dos campos e o que a aba mostra</b></summary>

- `id` (obrigatório, único: letras, números, `-`, `_`), `name` e `kind` (obrigatórios). `kind`: `frontend`, `backend`, `worker`, `external`, `infra`, `data`.
- `path` (obrigatório): relativo à pasta do `system-map.json`, sem sair dela. Uma pasta (um repositório inteiro ou uma subpasta de monorepo), um arquivo ou uma **lista** deles; `"."` é a pasta inteira. Quando caminhos se sobrepõem, o mais específico ganha.
- Opcionais: `description`, `contract` (OpenAPI, arquivo de tipos…), `agents_md` (um `.md`; sem ele, vale `<pasta do serviço>/AGENTS.md` se existir), `owner`, `repo`, `url`. Campos próprios: `x-<nome>`.
- `links`: `from`/`to` têm que ser ids existentes e diferentes; `type`: `http`, `event`, `queue`, `nginx`, `db`, `cms`, `other` (evento e fila tracejados); `label` e `description` opcionais.
- A validação é estrita; os erros aparecem na aba com o lugar (`services[2].id`) e o que for válido continua desenhado.

A aba mostra um grafo em camadas (calculado no servidor, sem biblioteca) com pan e zoom, os serviços que a sessão leu ou editou (amarelo, com contadores) e o último (ponto verde), o **caminho da sessão** em ordem, um painel por serviço (descrição, ligações, contrato, o AGENTS.md renderizado, os arquivos que o agente tocou ali) e o **possível drift**: pastas de projeto fora do mapa, serviços cujo path não existe, arquivos tocados fora de qualquer serviço. Sem mapa, lista as pastas-filhas com cara de projeto e oferece criar um `system-map.json` inicial (mostra o caminho exato e só grava se o arquivo não existir).
</details>

## Privacidade e segurança

- **Só local.** Nada sai da sua máquina: sem telemetria, sem CDN, sem requisições externas. Por padrão o servidor escuta em `127.0.0.1`.
- **O que é gravado** (uma linha JSON por evento em `~/.inkwatch/events.jsonl`): horário, sessão, pasta, evento e ferramenta, o caminho do arquivo (e se foi criado/editado, o trecho de um Read), comando e descrição do Bash, padrão de busca, URL, lista de tarefas, nome da skill, o seu pedido (cortado em 600 caracteres), sucesso/erro e exit code, nome da máquina, branch do git, `CLAUDE_CODE_ENTRYPOINT`, o caminho do transcript e, no `ExitPlanMode`, o texto do plano (até 12 mil caracteres).
- **O que não é gravado:** conteúdo de arquivo e saída de comando.
- **Filtro de segredos:** segredos óbvios em comandos e textos (tokens, `password=`, `Authorization:`, hex/base64 longos, chaves como `sk-…`, `ghp_…`, `AKIA…`) viram `[redacted]`. É um filtro de boa-fé, não uma garantia.
- Os *por quês* são lidos pelo servidor sob demanda do transcript que o próprio Claude Code grava, só de arquivos `.jsonl` dentro da sua pasta do Claude (`~/.claude`, com links simbólicos resolvidos), e nunca vão para o log.
- A aba **contexto** lê o mesmo transcript, e os transcripts dos subagentes da sessão ao lado dele (`<sessão>/subagents/`), sob a mesma regra. Ela mostra os resumos das compactações e os prompts e relatórios trocados com subagentes (com segredos ocultados, cortados entre 16.000 e 24.000 caracteres); eles vão para a página sob demanda e nunca são gravados no log.
- A página lê arquivos do projeto só para mostrar, só dentro da pasta da sessão (link simbólico para fora é recusado), texto até 300 KB.
- As escritas das abas Setup e mapa exigem um token por execução, conferem o `Origin` e só criam arquivos dentro do projeto (`.claude/skills/<nome>/SKILL.md`, com `.bak` antes de sobrescrever; `AGENTS.md`, `CLAUDE.md`, `system-map.json` só se ainda não existirem).
- O log pode conter caminhos e comandos dos repositórios da sua empresa: ele fica fora de qualquer repo, mas **nunca o commite** nem anexe em ticket. Apague quando quiser com `rm ~/.inkwatch/events.jsonl` (a página percebe e recomeça).

## Observações e limites

- **O CLAUDE.md não aparece como leitura.** O Claude Code carrega o `CLAUDE.md` sozinho no início da sessão, fora da ferramenta Read, então o painel não consegue provar que foi usado. O `AGENTS.md` só é carregado quando não há `CLAUDE.md`/`CLAUDE.local.md`, ou quando o `CLAUDE.md` o importa com `@AGENTS.md` ([doc](https://code.claude.com/docs/en/memory)).
- **Lista de tarefas:** nos modelos mais novos as ferramentas de tarefa ficam desligadas a menos que você abra o Claude Code com `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`; sem elas o card Tarefa atual fica vazio.
- **Rótulos de "aberta por"** vêm do `CLAUDE_CODE_ENTRYPOINT`: `cli` (terminal), `sdk-cli` (`claude -p`), `sdk-ts`/`sdk-py` (Agent SDK), `claude-vscode`, `claude-desktop`, `claude-code-github-action`, `mcp`. Valores desconhecidos aparecem crus.
- Referências de skill, plano × execução e drift são **heurísticas** (comparação de texto) e estão marcadas assim na interface.
- Ações de subagente não têm *por quê* (o texto delas fica em outro transcript).
- **O tamanho do contexto** é o que o modelo recebeu em cada requisição (tokens de entrada mais os de cache), como está no transcript. O transcript não informa a janela do modelo, então a porcentagem supõe 200k tokens, ou 1M quando a sessão passa de 200k; defina com `--context-window <tokens>`. A página avisa quando a janela é uma suposição.
- Os **agentes** são lidos dos transcripts dos subagentes a cada poucos segundos. "Parado há um tempo" quer dizer que o agente não terminou e não escreveu nada por 5 minutos: um comando longo, uma espera, ou uma execução interrompida.
- Os hooks valem só para sessões **novas**.

## Desinstalar

```bash
./uninstall.sh                               # tira só as entradas do inkwatch de ~/.claude/settings.json
./uninstall.sh --project ~/projects/my-app   # ou do .claude/settings.local.json daquele projeto
scripts/launchagent.sh uninstall             # se você ligou o início automático
rm -rf ~/.inkwatch                           # opcional: a cópia do hook, o log e a chave de acesso
```

## Projetos parecidos

- [disler/claude-code-hooks-multi-agent-observability](https://github.com/disler/claude-code-hooks-multi-agent-observability): monitoramento em tempo real de agentes do Claude Code por eventos de hook.
- [simple10/agents-observe](https://github.com/simple10/agents-observe): observabilidade em tempo real de sessões e multiagentes do Claude Code.
- [NirDiamant/claude-watch](https://github.com/NirDiamant/claude-watch): painel de observabilidade em tempo real para o Claude Code, com visualização da lógica do projeto e busca.
- [MrArcher23/arrow](https://github.com/MrArcher23/arrow): visualizador de auditoria leve, no desktop, dos arquivos que o Claude Code tocou, com diff por sessão.

## Contribuir

Relatos de bug, traduções e pull requests são bem-vindos: veja o [CONTRIBUTING.md](CONTRIBUTING.md) (inclui como adicionar um idioma).

## Licença

[MIT](LICENSE) © 2026 JoseMMello. As fontes empacotadas, Patrick Hand e Nunito, estão sob a SIL Open Font License 1.1 ([`public/fonts/OFL-*.txt`](public/fonts)).
