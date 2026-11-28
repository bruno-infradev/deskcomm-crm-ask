/** Leitura (só leitura) das mensagens e dos leads para a fila de follows. Ver `follows.ts` para as regras. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { calcularFollows, type FilaDaSessao, type MensagemFollow } from "./follows";

const FUSO_SP = "-03:00";
const PAGINA = 1000;
const MAX_PAGINAS = 100;
const LOTE_CONTATOS = 200;
const MS_POR_DIA = 24 * 60 * 60 * 1000;

interface LinhaBruta {
  conversation_id: string;
  channel_session_id: string;
  contact_id: string | null;
  direction: string;
  sent_at: string | null;
  created_at: string;
  body: string | null;
}

export interface NomeDoContato {
  nome: string;
  telefone: string | null;
}

export interface FollowsCarregados {
  filas: Map<string, FilaDaSessao>;
  contatos: Map<string, NomeDoContato>;
}

export async function carregarFollows(
  admin: SupabaseClient,
  params: { orgId: string; dia: string; idsSessoes: string[] },
): Promise<{ ok: true; dados: FollowsCarregados } | { ok: false; erro: string }> {
  const { orgId, dia, idsSessoes } = params;
  if (idsSessoes.length === 0) return { ok: true, dados: { filas: new Map(), contatos: new Map() } };
  const fimDoDia = new Date(new Date(`${dia}T00:00:00${FUSO_SP}`).getTime() + MS_POR_DIA).toISOString();

  const linhas: LinhaBruta[] = [];
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, channel_session_id, contact_id, direction, sent_at, created_at, body, conversations!inner(is_group)")
      .eq("organization_id", orgId)
      .eq("conversations.is_group", false)
      .in("channel_session_id", idsSessoes)
      .in("direction", ["inbound", "outbound"])
      .lt("created_at", fimDoDia)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(pagina * PAGINA, pagina * PAGINA + PAGINA - 1);
    if (error) return { ok: false, erro: error.message };
    linhas.push(...((data ?? []) as unknown as LinhaBruta[]));
    if ((data ?? []).length < PAGINA) break;
  }

  const mensagens: MensagemFollow[] = linhas
    .map((l) => ({ conversation_id: l.conversation_id, channel_session_id: l.channel_session_id, contact_id: l.contact_id, direction: l.direction, t: l.sent_at ?? l.created_at, body: l.body }))
    .filter((m) => m.t < fimDoDia);

  const contatoIds = [...new Set(mensagens.map((m) => m.contact_id).filter((c): c is string => !!c))];
  const encerrados = new Set<string>(); // contatos com lead ganho ou perdido
  const contatos = new Map<string, NomeDoContato>();
  for (let i = 0; i < contatoIds.length; i += LOTE_CONTATOS) {
    const lote = contatoIds.slice(i, i + LOTE_CONTATOS);
    const [{ data: leads, error: e1 }, { data: pessoas, error: e2 }] = await Promise.all([
      admin.from("crm_leads").select("contact_id, status").eq("organization_id", orgId).in("contact_id", lote).in("status", ["won", "lost"]),
      admin.from("contacts").select("id, name, display_name, phone_number").eq("organization_id", orgId).in("id", lote),
    ]);
    if (e1 || e2) return { ok: false, erro: (e1 ?? e2)!.message };
    for (const l of leads ?? []) encerrados.add(l.contact_id as string);
    for (const p of pessoas ?? []) {
      contatos.set(p.id as string, { nome: ((p.display_name ?? p.name) as string | null) ?? "Sem nome", telefone: (p.phone_number as string | null) ?? null });
    }
  }
  const ignorar = new Set(mensagens.filter((m) => m.contact_id && encerrados.has(m.contact_id)).map((m) => m.conversation_id));
  return { ok: true, dados: { filas: calcularFollows(mensagens, dia, idsSessoes, ignorar), contatos } };
}
