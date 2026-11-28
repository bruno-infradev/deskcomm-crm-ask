/**
 * Social selling contado sozinho a partir das DMs do Instagram no CRM (T-20261128-004, Bruno aprovou em 28/11/2026).
 * Só calcula; a rota lê. Por dia de São Paulo, conta pessoas distintas (uma conversa = uma pessoa):
 * - dms_enviadas: pessoas que receberam mensagem nossa no dia;
 * - respostas: pessoas que escreveram no dia e já tinham recebido mensagem nossa antes (ou no mesmo dia, antes da resposta);
 * - whatsapp: conversas em que, no dia, nós mandamos link de WhatsApp (wa.me, api.whatsapp.com) ou a pessoa passou um telefone.
 * Vendedor = quem enviou pelo inbox do CRM (`sent_by_user_id`); DM digitada no app do Instagram não tem autor,
 * então cai no responsável da conversa e, sem ele, em "equipe".
 */
export interface MensagemSocial {
  conversation_id: string;
  direction: string;
  t: string; // ISO
  body: string | null;
  sent_by_user_id: string | null;
}
export interface ContagemSocial {
  dms_enviadas: number;
  respostas: number;
  whatsapp: number;
}
export const EQUIPE = "equipe";
export const zerada = (): ContagemSocial => ({ dms_enviadas: 0, respostas: 0, whatsapp: 0 });

const LINK_WHATSAPP = /(wa\.me\/|api\.whatsapp\.com|whatsapp\.com\/send|chat\.whatsapp\.com)/i;
const TELEFONE_BR = /(\+?55\s?)?\(?\b\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/;
const diaSP = (iso: string): string => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

export function contarSocial(
  mensagens: readonly MensagemSocial[],
  responsavelDaConversa: ReadonlyMap<string, string | null>,
  dias: readonly string[],
): Map<string, { total: ContagemSocial; por_vendedor: Map<string, ContagemSocial> }> {
  const resultado = new Map(dias.map((d) => [d, { total: zerada(), por_vendedor: new Map<string, ContagemSocial>() }]));
  const porConversa = new Map<string, MensagemSocial[]>();
  for (const m of mensagens) (porConversa.get(m.conversation_id) ?? porConversa.set(m.conversation_id, []).get(m.conversation_id))!.push(m);

  for (const [conversaId, lista] of porConversa) {
    const msgs = [...lista].sort((a, b) => a.t.localeCompare(b.t));
    for (const dia of dias) {
      const alvo = resultado.get(dia)!;
      const doDia = msgs.filter((m) => diaSP(m.t) === dia);
      if (doDia.length === 0) continue;
      const saidas = doDia.filter((m) => m.direction === "outbound");
      const autor = saidas.find((m) => m.sent_by_user_id)?.sent_by_user_id ?? responsavelDaConversa.get(conversaId) ?? EQUIPE;
      const soma = (campo: keyof ContagemSocial) => {
        alvo.total[campo] += 1;
        const v = alvo.por_vendedor.get(autor) ?? alvo.por_vendedor.set(autor, zerada()).get(autor)!;
        v[campo] += 1;
      };
      if (saidas.length > 0) soma("dms_enviadas");
      const primeiraNossa = msgs.find((m) => m.direction === "outbound")?.t;
      if (primeiraNossa && doDia.some((m) => m.direction === "inbound" && m.t > primeiraNossa)) soma("respostas");
      if (doDia.some((m) => (m.direction === "outbound" && LINK_WHATSAPP.test(m.body ?? "")) || (m.direction === "inbound" && TELEFONE_BR.test(m.body ?? "")))) soma("whatsapp");
    }
  }
  return resultado;
}
