# SENTRY NOC — pacote preparado para Netlify

Este pacote mantém o HTML do painel (`index.html`) e acrescenta uma Netlify Scheduled Function chamada `sentry-monitor`. A função consulta a API de status SIP uma vez por minuto, persiste o último estado no Netlify Blobs e envia alerta ao Telegram quando confirma uma queda ou recuperação.

## O que o backend monitora

- Por padrão, monitora todos os ramais devolvidos pela API para `SENTRY_ACCOUNT_CODE`. Para limitar a lista, informe `SENTRY_EXTENSIONS` como números separados por vírgula, por exemplo `101,102,205`.
- Considera offline apenas depois do número de observações consecutivas definido em `SENTRY_OFFLINE_CONFIRMATIONS` (padrão: 2). Assim, a primeira falha isolada não dispara alerta.
- Na primeira execução, registra uma linha de base e não envia alertas retrospectivos. A partir daí, avisa quando uma queda é confirmada e quando um ramal alertado volta.
- O estado e a fila de alertas pendentes ficam em armazenamento durável do Netlify Blobs; não dependem do navegador nem de `localStorage`.

Este backend cobre estados online/offline. Não transfere o histórico de chamadas, tempo em uso, latência, IP ou os dados de Analytics hoje armazenados localmente pelo painel. O dashboard existente continua sendo uma aplicação no navegador; o agendador acrescenta monitoramento e alertas server-side, mas não transforma todo o Analytics local em histórico de nuvem.

## Limite de frequência

A função está configurada com cron `* * * * *` (uma execução por minuto). O Netlify documenta limite de execução de 30 segundos para Scheduled Functions. Portanto, isto não é uma verificação contínua a cada 5 segundos: alertas podem levar cerca de 1–2 minutos para confirmar uma queda, além do tempo de execução da plataforma. Agendamentos automáticos só são executados no deploy publicado de produção; previews podem ser invocados manualmente, mas não rodam automaticamente.

## Publicação

1. Envie esta pasta para um repositório Git e conecte o repositório ao Netlify. A pasta raiz do site deve conter `netlify.toml`, `package.json`, `index.html` e `netlify/functions/`.
2. O Netlify instalará as dependências e publicará o site. Não publique apenas o HTML por drag-and-drop: isso não configura as funções server-side.
3. No painel do site Netlify, abra **Site configuration → Environment variables** e configure os valores abaixo. Depois de alterar variáveis, faça um novo deploy.
4. Confirme em **Functions** que `sentry-monitor` aparece como **Scheduled**, confira a próxima execução e consulte os logs após o horário previsto. O botão **Run now** pode ser usado para teste manual.

## Variáveis de ambiente

Obrigatória para executar as consultas:

- `SENTRY_ACCOUNT_CODE`: código de conta consultado pela API SIP. O valor padrão do app anexado é `maximaseg`; confirme que é a conta desejada.

Para receber alertas Telegram, configure também:

- `TELEGRAM_BOT_TOKEN`: token do bot.
- `TELEGRAM_CHAT_IDS`: um ou mais IDs de destino, separados por vírgula.

Outras variáveis opcionais:

- `SENTRY_EXTENSIONS`: ramais separados por vírgula; vazio monitora todos os retornados para a conta.
- `SENTRY_OFFLINE_CONFIRMATIONS`: observações offline consecutivas exigidas, padrão `2`.
- `SENTRY_API_TIMEOUT_MS`: timeout da API SIP, padrão `12000` (máximo aceito `20000`).
- `SENTRY_TIME_ZONE`: fuso usado nos horários das mensagens, padrão `America/Sao_Paulo`.

Há um modelo em `.env.example`. **Não** cole o token real do Telegram no HTML, em repositório público ou no arquivo de exemplo; cadastre-o como variável de ambiente secreta do Netlify.

## Teste local do código

```bash
npm install
npm test
npm run build
```

Para executar a função localmente, instale a CLI oficial do Netlify e use `netlify dev` / `netlify functions:invoke sentry-monitor`; a invocação local é manual, não um cron ativo. A execução automática começa depois da publicação de produção.

## Notas de segurança e operação

- O token do bot é lido apenas pela função server-side; o código do agendador não o incorpora ao HTML.
- A primeira observação cria a linha de base sem notificação. Para receber alertas de eventos posteriores, configure o bot e os IDs dos chats.
- Se o Telegram não estiver configurado, o estado ainda será atualizado e o log indicará que os alertas não foram enviados; configure os dois valores para receber notificações.
- A função valida respostas vazias/incompatíveis e preserva o estado anterior em falhas da API, evitando declarar todos os ramais offline por erro de consulta.
- O app HTML original ainda possui suas próprias configurações locais de Telegram e seu monitor visual no browser. Para alertas independentes do navegador, use as variáveis do Netlify como fonte de configuração do agendador.

## Referências oficiais

- [Netlify Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/)
- [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/)
