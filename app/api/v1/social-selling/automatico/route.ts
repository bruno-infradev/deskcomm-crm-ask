/**
 * GET /api/v1/social-selling/automatico?dia=AAAA-MM-DD (T-20261128-004): DMs enviadas, respostas e conversas que viraram
 * WhatsApp no Instagram conectado (Conexões > Redes sociais), de segunda a sexta da semana do dia, por vendedor.
 * Só leitura. Regras em `lib/metrics/social-selling-auto.ts`. Sessão de qualquer papel da org; a org vem da sessão.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { isServiceRoleConfigured } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { SOCIAL_PROVIDER } from "@/lib/channels/social/catalog";
import { diasDaSemana } from "@/lib/metrics/social-selling";
import { contarSocial, type MensagemSocial } from "@/lib/metrics/social-selling-auto";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const FUSO_SP = "-03:00";
const PAGINA = 1000;
const MAX_PAGINAS = 100;
const MS_POR_DIA = 24 * 60 * 60 * 1000;
const querySchema = z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const hojeEmSP = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

interface Linha {
  conversation_id: string;
  direction: string;
  sent_at: string | null;
  created_at: string;
  body: string | null;
  sent_by_user_id: string | null;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "social_selling" });
  if (!authz.ok) return authz.response;
  if (!isServiceRoleConfigured()) return fail("service_unavailable", "Leitura administrativa não configurada.", 503, { requestId });
  const parsed = querySchema.safeParse({ dia: new URL(req.url).searchParams.get("dia") ?? undefined });
  if (!parsed.success) return fail("validation_failed", "Query inválida.", 422, { requestId });
  const dia = parsed.data.dia ?? hojeEmSP();
  const dias = diasDaSemana(dia);
  const fim = new Date(new Date(`${dias[dias.length - 1]}T00:00:00${FUSO_SP}`).getTime() + MS_POR_DIA);

  const admin = createAdminClient();
  const { data: canais, error: e1 } = await admin
    .from("channel_sessions")
    .select("id, display_name")
    .eq("organization_id", authz.org.orgId)
    .eq("provider", SOCIAL_PROVIDER)
    .is("archived_at", null);
  if (e1) return fail("internal_error", e1.message, 500, { requestId });
  const idsCanais = (canais ?? []).map((c) => c.id as string);
  if (idsCanais.length === 0) return ok({ dia, conectado: false, dias: [], nomes: {} }, { requestId });

  // Mensagens do começo da semana até o fim; o histórico anterior só importa para "já tinha recebido mensagem nossa".
  const linhas: Linha[] = [];
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, direction, sent_at, created_at, body, sent_by_user_id")
      .eq("organization_id", authz.org.orgId)
      .in("channel_session_id", idsCanais)
      .in("direction", ["inbound", "outbound"])
      .lt("created_at", fim.toISOString())
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(pagina * PAGINA, pagina * PAGINA + PAGINA - 1);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    linhas.push(...((data ?? []) as unknown as Linha[]));
    if ((data ?? []).length < PAGINA) break;
  }
  const mensagens: MensagemSocial[] = linhas
    .map((l) => ({ conversation_id: l.conversation_id, direction: l.direction, t: l.sent_at ?? l.created_at, body: l.body, sent_by_user_id: l.sent_by_user_id }))
    .filter((l) => l.t < fim.toISOString());

  const ids = [...new Set(mensagens.map((m) => m.conversation_id))];
  const responsavel = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin.from("conversations").select("id, assigned_to_user_id").in("id", ids.slice(i, i + 200));
    if (error) return fail("internal_error", error.message, 500, { requestId });
    for (const c of data ?? []) responsavel.set(c.id as string, (c.assigned_to_user_id as string | null) ?? null);
  }

  const contado = contarSocial(mensagens, responsavel, dias);
  const idsVendedores = [...new Set([...contado.values()].flatMap((d) => [...d.por_vendedor.keys()]))].filter((id) => id !== "equipe");
  const nomes: Record<string, string> = {};
  await Promise.all(idsVendedores.map(async (id) => {
    const { data } = await admin.auth.admin.getUserById(id);
    nomes[id] = (data?.user?.user_metadata?.full_name as string | undefined) ?? data?.user?.email ?? "Sem nome";
  }));
  return ok(
    { dia, conectado: true, canais: (canais ?? []).map((c) => c.display_name), nomes, dias: dias.map((d) => ({ dia: d, total: contado.get(d)!.total, por_vendedor: Object.fromEntries(contado.get(d)!.por_vendedor) })) },
    { requestId },
  );
}
