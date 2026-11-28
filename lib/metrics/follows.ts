/**
 * Fila "Follow de hoje" do comercial ASK (T-20261128-001, Bruno aprovou em 28/11/2026).
 * Só calcula: nada aqui envia mensagem nem muda lead de etapa. O vendedor envia à mão.
 *
 * Regras:
 * - Conversa individual (sem grupo) de um número com vendedor responsável, lida por `conversation_id`.
 * - "Responder agora": a última mensagem é do lead (sem retorno nosso). Mais antigo primeiro, últimos 7 dias. Ficam fora recusas
 *   ("não, obrigado") e respostas automáticas, separadas por texto.
 * - Follow devido: o lead já foi abordado (1ª saída) e não mandou nada desde então. O toque é D+2, D+4 ou D+7 contados
 *   do dia da 1ª abordagem; quem já recebeu k follows em dias diferentes está no toque k+1. Aparece no dia do toque
 *   e no dia seguinte com a etiqueta "atrasado". Depois do D+7 sem resposta sai da fila e vira sugestão "Follow up futuro ou Perdido".
 * - Feito = mensagem nossa no dia a um lead já abordado em dia anterior (mesma conta da análise de 27/11).
 */
export interface MensagemFollow {
  conversation_id: string;
  channel_session_id: string;
  contact_id: string | null;
  direction: string;
  t: string; // sent_at ou created_at (ISO)
  body: string | null;
}

export type Toque = "responder_agora" | "D+2" | "D+4" | "D+7" | "encerrar";
export const OFFSETS_DO_TOQUE = [2, 4, 7] as const;
const MS_POR_DIA = 24 * 60 * 60 * 1000;
const ATRASO_MAXIMO_DIAS = 1;
const JANELA_RESPONDER_DIAS = 7;
const UMA_HORA_MS = 60 * 60 * 1000;
const JANELA_ENCERRAR_DIAS = 30;

export interface ItemDaFila {
  conversation_id: string;
  contact_id: string | null;
  channel_session_id: string;
  toque: Toque;
  dias_desde_abordagem: number | null;
  atrasado?: boolean; // follow devido ontem (ou antes) e ainda não feito
  esperando_desde: string; // última mensagem do lead (responder agora) ou nossa última saída
  previa: string | null;
  sugestao?: string;
}
export interface ContagemFollows {
  devidos_hoje: number;
  feitos_hoje: number;
  feitos_sem_resposta: number; // lead não tinha respondido (insistência)
  retornos_a_quem_respondeu: number; // lead tinha escrito por último e nós voltamos
  respostas_a_follow: number;
  responder_agora: number; // = sem retorno nosso, últimos 7 dias, sem recusa e resposta automática
  sem_retorno_mais_1h: number;
  atrasados: number;
}
export interface FilaDaSessao {
  channel_session_id: string;
  itens: ItemDaFila[];
  contagem: ContagemFollows;
}

const diaSP = (iso: string): string => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const diffDias = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_POR_DIA);

const RECUSA = /\b(n[aã]o,?\s+(obrigad[oa]|tenho\s+interesse|quero|preciso)|sem\s+interesse|n[aã]o\s+me\s+(chame|envie|mande)|pare\s+de\s+(enviar|mandar)|sair|descadastr)/i;
const AUTOMATICA = /(mensagem\s+autom[aá]tica|resposta\s+autom[aá]tica|hor[aá]rio\s+de\s+atendimento|fora\s+do\s+hor[aá]rio|agradecemos\s+(o\s+seu\s+)?contato|estamos\s+ausentes|no\s+momento\s+n[aã]o\s+(estamos|podemos)\s+atend|digite\s+\d|selecione\s+uma\s+op[cç][aã]o|agradece\s+(o\s+seu\s+|seu\s+)?contato|no\s+momento\s+n[aã]o\s+(consigo|posso)\s+(responder|atender)|aviso\s+claro|sua\s+linha\s+.*bloqueada|atendimentos?\s+em\s+)/i;
const AGRADECIMENTO_SOLTO = /^\s*(entendi|entendido|claro|bom dia|boa tarde|boa noite|ok|okay|obrigad[oa]|blz|beleza|certo|tudo bem|sim)[\s.!]*$/i;
const LINK_OU_PRECO = /(https?:\/\/|www\.|R\$\s?\d)/i;
/** Recusa, resposta automática, SMS de operadora, spam (link ou preço sem pergunta), 1 caractere e "Entendi/Claro/Bom dia" soltos: não pedem retorno. */
export const ehRecusaOuAutomatica = (texto: string | null): boolean => {
  if (!texto) return false;
  const t = texto.trim();
  if (t.length <= 1 || /^[?!.\s]+$/.test(t)) return true;
  if (RECUSA.test(t) || AUTOMATICA.test(t) || AGRADECIMENTO_SOLTO.test(t)) return true;
  return LINK_OU_PRECO.test(t) && !t.includes("?");
};

const previa = (t: string | null): string | null => (t ? t.replace(/\s+/g, " ").trim().slice(0, 140) : null);

export function calcularFollows(
  mensagens: readonly MensagemFollow[],
  hoje: string,
  idsSessoes: readonly string[],
  /** conversas a ignorar na fila (lead ganho ou perdido). */
  ignorar: ReadonlySet<string> = new Set(),
): Map<string, FilaDaSessao> {
  const referencia = Math.min(Date.now(), Date.parse(`${hoje}T23:59:59-03:00`));
  const porConversa = new Map<string, MensagemFollow[]>();
  for (const m of mensagens) (porConversa.get(m.conversation_id) ?? porConversa.set(m.conversation_id, []).get(m.conversation_id))!.push(m);

  const resultado = new Map<string, FilaDaSessao>(
    idsSessoes.map((id) => [id, { channel_session_id: id, itens: [], contagem: { devidos_hoje: 0, feitos_hoje: 0, feitos_sem_resposta: 0, retornos_a_quem_respondeu: 0, respostas_a_follow: 0, responder_agora: 0, sem_retorno_mais_1h: 0, atrasados: 0 } }]),
  );

  for (const [conversaId, lista] of porConversa) {
    const msgs = [...lista].sort((a, b) => a.t.localeCompare(b.t));
    const fila = resultado.get(msgs[0]!.channel_session_id);
    if (!fila) continue;
    const saidas = msgs.filter((m) => m.direction === "outbound");
    const ultima = msgs[msgs.length - 1]!;
    const contactId = msgs[0]!.contact_id;

    // Feitos e respostas a follow (contagem do dia, independe de a fila estar aberta).
    const primeiraSaida = saidas[0];
    if (primeiraSaida) {
      const diaDaPrimeira = diaSP(primeiraSaida.t);
      const saidasHoje = saidas.filter((m) => diaSP(m.t) === hoje);
      if (diaDaPrimeira < hoje && saidasHoje.length > 0) {
        fila.contagem.feitos_hoje += 1;
        const primeiraHoje = saidasHoje[0]!.t;
        const antes = [...msgs].reverse().find((m) => m.t < primeiraHoje);
        if (antes?.direction === "inbound") fila.contagem.retornos_a_quem_respondeu += 1;
        else fila.contagem.feitos_sem_resposta += 1;
        if (msgs.some((m) => m.direction === "inbound" && m.t > primeiraHoje && diaSP(m.t) === hoje)) fila.contagem.respostas_a_follow += 1;
      }
    }

    if (ignorar.has(conversaId)) continue;
    const base = { conversation_id: conversaId, contact_id: contactId, channel_session_id: fila.channel_session_id };

    if (ultima.direction === "inbound") {
      const dias = diffDias(diaSP(ultima.t), hoje);
      if (dias > JANELA_RESPONDER_DIAS || ehRecusaOuAutomatica(ultima.body)) continue;
      fila.itens.push({ ...base, toque: "responder_agora", dias_desde_abordagem: primeiraSaida ? diffDias(diaSP(primeiraSaida.t), hoje) : null, esperando_desde: ultima.t, previa: previa(ultima.body) });
      fila.contagem.responder_agora += 1;
      if (referencia - Date.parse(ultima.t) > UMA_HORA_MS) fila.contagem.sem_retorno_mais_1h += 1;
      continue;
    }

    if (!primeiraSaida) continue;
    const t0 = primeiraSaida.t;
    if (msgs.some((m) => m.direction === "inbound" && m.t > t0)) continue; // o lead respondeu em algum momento: não é follow frio
    const dias = diffDias(diaSP(t0), hoje);
    const diasDeFollow = new Set(saidas.filter((m) => diaSP(m.t) > diaSP(t0)).map((m) => diaSP(m.t)));
    const feitos = diasDeFollow.size;
    const ultimaSaida = saidas[saidas.length - 1]!;
    const toqueDevido = OFFSETS_DO_TOQUE[feitos];
    if (toqueDevido !== undefined && dias >= toqueDevido && dias <= toqueDevido + ATRASO_MAXIMO_DIAS) {
      const atrasado = dias > toqueDevido;
      fila.itens.push({ ...base, toque: `D+${toqueDevido}` as Toque, dias_desde_abordagem: dias, esperando_desde: ultimaSaida.t, previa: previa(ultimaSaida.body), atrasado });
      fila.contagem.devidos_hoje += 1;
      if (atrasado) fila.contagem.atrasados += 1;
    } else if (dias > OFFSETS_DO_TOQUE[OFFSETS_DO_TOQUE.length - 1]! && dias <= JANELA_ENCERRAR_DIAS && diaSP(ultimaSaida.t) !== hoje) {
      fila.itens.push({ ...base, toque: "encerrar", dias_desde_abordagem: dias, esperando_desde: ultimaSaida.t, previa: previa(ultimaSaida.body), sugestao: "Mover para Follow up futuro (com data) ou Perdido" });
    }
  }

  for (const fila of resultado.values()) {
    fila.itens.sort((a, b) => a.esperando_desde.localeCompare(b.esperando_desde));
  }
  return resultado;
}

export const CONTAGEM_ZERADA: ContagemFollows = { devidos_hoje: 0, feitos_hoje: 0, feitos_sem_resposta: 0, retornos_a_quem_respondeu: 0, respostas_a_follow: 0, responder_agora: 0, sem_retorno_mais_1h: 0, atrasados: 0 };

export function somarContagens(lista: readonly ContagemFollows[]): ContagemFollows {
  return lista.reduce<ContagemFollows>((t, c) => ({
    devidos_hoje: t.devidos_hoje + c.devidos_hoje,
    feitos_hoje: t.feitos_hoje + c.feitos_hoje,
    feitos_sem_resposta: t.feitos_sem_resposta + c.feitos_sem_resposta,
    retornos_a_quem_respondeu: t.retornos_a_quem_respondeu + c.retornos_a_quem_respondeu,
    respostas_a_follow: t.respostas_a_follow + c.respostas_a_follow,
    responder_agora: t.responder_agora + c.responder_agora,
    sem_retorno_mais_1h: t.sem_retorno_mais_1h + c.sem_retorno_mais_1h,
    atrasados: t.atrasados + c.atrasados,
  }), CONTAGEM_ZERADA);
}
