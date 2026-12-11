# Relaybird API

[English](README.md) | Português

API REST e Socket.IO do Relaybird, um SaaS multi-tenant de atendimento com IA: respostas a partir dos seus documentos, com fontes, e passagem ao vivo para um atendente humano.

> **Status:** em construção (Fase 0: fundação).

- Stack: Express 5, TypeScript, Drizzle ORM, PostgreSQL com pgvector, Socket.IO.
- Repositório complementar: [Relaybird](https://github.com/Plovatto/Relaybird), app web (painel, site público e widget).
- Os requisitos têm IDs estáveis (`RF-`, `RN-`, `SEG-`, `RNF-`, `PRIV-`), citados em issues, commits, testes e pull requests.

## Docker

Construa e rode a imagem com um arquivo de env (veja `.env.example`). A imagem define `NODE_ENV=production`, que recusa o provedor de LLM fake, e os provedores reais chegam na Fase 3; até lá, adicione `-e NODE_ENV=development` para rodar localmente:

```sh
docker build -t relaybird-api .
docker run --rm -p 3001:3001 -e NODE_ENV=development --env-file .env relaybird-api
```

Cada push na `main` publica a imagem em `ghcr.io/plovatto/relaybird-api` com as tags `latest` e `sha-<sha curto>`.

## Deploy (VM)

Os arquivos em [`deploy/`](deploy) executam a imagem publicada em uma única VM, acessada por um Cloudflare Tunnel, então a VM não abre nenhuma porta e o proxy reverso dela fica intocado. O boot em produção precisa de um provedor de LLM real, que chega na Fase 3: o servidor recusa `LLM_PROVIDER=fake` em produção, o chat e os embeddings do Gemini estão implementados (`GEMINI_CHAT_MODELS` é uma lista separada por vírgulas, tentada em ordem) e o chat do Groq também está implementado (`GROQ_MODELS`, mesmo formato). `LLM_PROVIDER` escolhe qual provedor tem os modelos tentados primeiro; os do outro vêm depois quando a chave dele está definida, e os embeddings sempre usam o Gemini.

1. Copie `deploy/compose.yaml` para `/opt/relaybird/compose.yaml`.
2. Crie `/etc/relaybird/api.env` a partir de `.env.example` com `NODE_ENV=production`, `TRUST_PROXY_HOPS=1` e valores reais, depois rode `chmod 600 /etc/relaybird/api.env`.
3. No Cloudflare Zero Trust, crie um túnel, adicione o hostname público `relaybird-api.plovatto.dev` apontando para `http://api:3001` e salve o token dele como `TUNNEL_TOKEN=<token>` em `/etc/relaybird/tunnel.env` (`chmod 600`).
4. Suba a stack com `docker compose -f /opt/relaybird/compose.yaml up -d`. A API escuta em `127.0.0.1:3101` no host, e o serviço `tunnel` sobe quando a API fica saudável.
5. Copie `deploy/systemd/relaybird-update.service` e `deploy/systemd/relaybird-update.timer` para `/etc/systemd/system/` e rode `systemctl daemon-reload && systemctl enable --now relaybird-update.timer`. A cada 15 minutos ele baixa a imagem mais recente, recria o contêiner se mudou e remove imagens com mais de uma semana.

O workflow `deploy.yml`, nos pull requests, valida o arquivo compose com `docker compose config`.

## Reembedding

Depois de trocar o modelo de embeddings, rode `npm run reembed` num checkout com o `.env` de produção: ele enfileira todos os documentos indexados para refazer os embeddings sem reaproveitar os vetores antigos, troca cada documento ao terminar e imprime quantos foram enfileirados.

## Dados de demonstração

`npm run db:seed` cria a organização de demonstração `Fernwood Plant Studio` (slug de `DEMO_ORG_SLUG`, padrão `fernwood-plant-studio`) com seis documentos Markdown em inglês de `seed/fernwood/` e os indexa até ficarem prontos. Usa o mesmo ambiente do servidor, roda as migrações antes e pode ser executado de novo: uma organização demo existente mantém seus documentos. Também grava as configurações do widget da organização demo: o host de `WEB_ORIGIN` é o domínio permitido (o modo de teste só liga para `localhost` e `127.0.0.1`) e a chave pública vem da variável opcional `DEMO_WIDGET_PUBLIC_KEY` (`pk_live_` mais 24 letras ou dígitos), senão das configurações existentes ou de uma nova gerada, então rodar o seed de novo mantém a chave. A chave pública é impressa no resumo (não é segredo) para a landing usar. A conta dona recebe uma senha aleatória que nunca é impressa. O seed também cria o agente demo `demo@relaybird.dev` (nome de exibição Alex, membro com o papel de agente, senha aleatória que nunca é impressa e sem códigos de recuperação) e 24 conversas de exemplo dos últimos 30 dias: respondidas com citações e avaliações, perguntas sem resposta, conversas transferidas para o Alex e encerradas, duas em espera e uma aberta. Elas só são inseridas enquanto a organização não tem nenhuma conversa, então rodar o seed de novo não adiciona nada.

## Avaliação

`npm run eval` faz as perguntas de `eval/*.yaml` (respondíveis, fora da base e tentativas de manipulação, em português e inglês) ao motor de respostas e escreve `eval/report.md` com acertos, recusas corretas, citações válidas e latência. Precisa de um provedor de LLM real no `.env` e da organização de demonstração já criada (`npm run db:seed`): recusa `LLM_PROVIDER=fake`, a menos que você passe `--allow-fake`, o que só serve para um teste rápido do fluxo. Em planos gratuitos, espace as perguntas com `npm run eval -- --delay-ms=4000` (milissegundos inteiros não negativos de espera entre os casos, padrão 0) para não estourar o limite de embeddings por minuto; o relatório informa o intervalo usado.

## Webhooks

O Relaybird envia eventos JSON assinados para os endpoints que você cadastrar, para ligar a um CRM, chat ou ferramenta de automação como n8n, Make ou Zapier.

**Eventos.** `conversation.created`, `conversation.handoff_requested`, `conversation.assigned`, `conversation.closed`, `message.created` (só mensagens do visitante), `contact.captured`, `document.ready` e `document.failed`. A ação "Enviar evento de teste" manda `webhook.test`, que nunca se assina.

**Envelope.** Toda requisição é um `POST` com este corpo, serializado com `JSON.stringify` sem espaços, nesta ordem de chaves:

```json
{ "id": "evt_...", "type": "conversation.handoff_requested", "createdAt": "2026-12-11T10:00:00.000Z", "organizationId": "...", "data": {} }
```

O `id` é o mesmo para todos os endpoints e para cada nova tentativa ou reenvio do mesmo evento, então deduplique pelo `id`. Cabeçalhos: `Content-Type: application/json`, `User-Agent: Relaybird-Webhooks/1.0`, `Relaybird-Event-Id`, `Relaybird-Event-Type` e `Relaybird-Signature: t=<segundos unix>,v1=<hex>`.

**Verificando a assinatura.** `v1` é o HMAC-SHA256, em hexadecimal, de `t + "." + corpoBruto`, com a string inteira do segredo (`whsec_...`, exibida só ao criar ou girar; a rotação vale na hora, sem sobreposição) como chave. Use os bytes brutos recebidos, não um objeto reserializado, compare em tempo constante e rejeite um `t` a mais de 5 minutos do seu relógio:

```js
const crypto = require('crypto');

const verify = (rawBody, header, secret, nowSeconds) => {
  const parts = Object.fromEntries(header.split(',').map((part) => part.split('=')));
  if (Math.abs(nowSeconds - Number(parts.t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(parts.t + '.' + rawBody).digest();
  const received = Buffer.from(parts.v1 || '', 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
};
```

Responda com qualquer status `2xx` em até 5 segundos; outras respostas e tempos esgotados são repetidos.

### Fluxo de exemplo no n8n

O arquivo [`n8n/relaybird-handoff.json`](n8n/relaybird-handoff.json) manda uma mensagem no Telegram para cada evento `conversation.handoff_requested` (e `webhook.test`): motivo, idioma e link da caixa de entrada, nunca as mensagens do visitante. Ele confere a assinatura antes e responde `401` quando não bate.

1. No Telegram, converse com o [@BotFather](https://t.me/BotFather), envie `/newbot` e guarde o token do bot. Mande uma mensagem qualquer para o bot novo (ou adicione-o a um grupo e escreva lá).
2. Descubra o id do chat: abra `https://api.telegram.org/bot<token>/getUpdates` no navegador e leia `message.chat.id` (negativo em grupos).
3. No n8n, escolha **Import from File** e selecione `n8n/relaybird-handoff.json`.
4. Abra o nó **Send Telegram message** e crie uma credencial do Telegram com o token do bot.
5. Abra o nó **Config** e preencha `webhookSecret` com o segredo do endpoint (`whsec_...`) e `telegramChatId` com o id do chat.
6. Ative o workflow, copie a URL de produção do nó **Webhook** (caminho `relaybird`) para um endpoint de webhook do Relaybird inscrito em `conversation.handoff_requested` e use "Enviar evento de teste" para conferir.

No n8n self-hosted, o nó de código **Verify signature** precisa do módulo `crypto` do Node: defina `NODE_FUNCTION_ALLOW_BUILTIN=crypto` no ambiente do n8n e reinicie.

## Como contribuir

Veja o [CONTRIBUTING.md](CONTRIBUTING.md) (em inglês). Vulnerabilidades devem ser reportadas como descrito no [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE) © 2026 Pandora Becker Lovatto
