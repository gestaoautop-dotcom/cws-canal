# CWS Media

Painel dos canais de YouTube da CWS em `canal.carolinew.net`: pauta → revisão → produtos e links → aprovação → publicação conferida → números. Leve, responsivo, claro/escuro, idioma automático (pt/en/es).

| Parte | Onde |
|---|---|
| Interface | `app/` |
| API, login e rotina diária | `src/media.js` |
| Regras (links, descrição, travas) | `src/rules.js` |
| Banco (D1 `cws-canal`) | `migrations/` |
| Testes | `test/` |
| Estúdio anterior (roteiros no Claude) | `/estudio`, código em `public/`, `src/worker.js`, `src/redirect.js` |

## Regras que o servidor garante
- A aprovação final vale para um pacote exato (título, descrição, arquivo, produtos, links). Qualquer mudança derruba a aprovação.
- Publicação só é registrada depois de conferida no YouTube: o vídeo existe e é do canal certo. O painel não envia vídeos.
- Link de afiliado: só domínio oficial, sem modelo ou placeholder, com modelo do produto confirmado e na conta certa. Link de uma empresa não entra no canal de outra.
- Em Shorts, a descrição sai sem URL, porque ela não é clicável.
- Número que não pôde ser lido aparece como "não disponível", nunca como zero.

## Login e segredos
O login usa a senha do app CWS, conferida pelo Worker `cws-leonardo` (service binding `LEONARDO`). Não há segredo neste repositório nem neste Worker.

## Rodar e publicar
- `npm ci && npm test`
- Banco novo: aplicar `migrations/0001_media.sql` no D1.
- Push na `main` publica (Workers Builds). Voltar atrás: em `wrangler.jsonc`, usar `"main": "src/redirect.js"` e tirar `assets`, `services` e `triggers`.
- Rotina diária às 07:17 (São Paulo): lê o feed público dos canais com ID confirmado.
- Backup do banco: Time Travel do D1.
