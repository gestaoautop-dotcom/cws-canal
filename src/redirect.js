// canal.carolinew.net → app CWS · Estúdio no Claude.
// Lá os ajustes automáticos usam a assinatura do Claude da Caroline (sem chave de API).
const APP = "https://claude.ai/artifact/EPzaKXKuRLzwCWiDR8mMMc";

export default {
  async fetch() {
    return Response.redirect(APP, 302);
  },
};
