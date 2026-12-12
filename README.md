# CWS · Estúdio

App estilo YouTube para aprovar as ideias do canal CWS. Cada ideia é um "vídeo": abrir mostra a proposta editorial e os botões Aprovar · Corrigir · Refinar · Rejeitar. Toda decisão fica no histórico com a versão da proposta.

- `public/index.html` — o app inteiro (leve, responsivo, claro/escuro, idioma automático pt/en/es)
- `src/worker.js` — API em Cloudflare Worker, dados no D1 `cws-canal` (tabelas criadas sozinhas no primeiro acesso)
- `wrangler.jsonc` — configuração, incluindo o domínio `canal.carolinew.net`

## Como está hoje
`canal.carolinew.net` redireciona para o app no Claude (https://claude.ai/artifact/EPzaKXKuRLzwCWiDR8mMMc), onde os ajustes automáticos usam a assinatura do Claude, sem chave de API. A versão própria (Worker + D1) continua no repositório para quando fizer sentido.

## Deploy da versão própria (opcional)
1. Cloudflare → Workers & Pages → Create → Import a repository → `cws-canal`. Build command vazio, deploy command `npx wrangler deploy`.
2. No Worker `cws-canal` → Settings → Variables and Secrets → adicionar **Secret** `STUDIO_TOKEN` com o código de acesso que você quiser, e o Secret `ANTHROPIC_API_KEY` (chave da Claude API) para os ajustes automáticos.
3. Abrir https://canal.carolinew.net e digitar o código.

Depois disso, todo push no GitHub publica sozinho.

Opcional, mais seguro: Cloudflare Zero Trust → Access → proteger `canal.carolinew.net` com login por e-mail.
