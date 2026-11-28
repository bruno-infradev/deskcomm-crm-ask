/**
 * GET /api/v1/metrics/follows — fila "Follow de hoje" por vendedor (T-20261128-001).
 * "Responder agora" no topo, depois os follows D+2/D+4/D+7 devidos e as sugestões de encerrar (Follow up futuro ou Perdido).
 * Só leitura: nenhuma mensagem sai e nenhum lead muda de etapa. Sessão: vendedor vê só a dele, manager+ vê todos.
 * Bearer do OS: vê todos. A org vem da sessão ou do token, nunca do query.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { isServiceRoleConfigured } from "@/lib/audit";
import { resolveAuthDual } from "@/lib/api/auth-dual";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK } from "@/lib/auth/types";
import { carregarFollows } from "@/lib/metrics/follows-carga";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({ dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const hojeEmSP = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ehBearer = (req.headers.get("authorization") ?? "").toLowerCase().startsWith("bearer ");
  let orgId: string;
  let veTodos: boolean;
  let usuarioId: string | null = null;
  if (ehBearer) {
    const dual = await resolveAuthDual(req, { requestId, resource: "metrics", role: "agent", scope: "mcp:read" });
    if (!dual.ok) return dual.response;
    orgId = dual.organizationId;
    veTodos = true;
  } else {
    const authz = await requireRole("agent", { requestId, resource: "metrics" });
    if (!authz.ok) return authz.response;
    orgId = authz.org.orgId;
    veTodos = ROLE_RANK[authz.org.role] >= ROLE_RANK.manager;
    usuarioId = authz.user.id;
  }
  if (!isServiceRoleConfigured()) return fail("service_unavailable", "Leitura administrativa não configurada.", 503, { requestId });

  const parsed = querySchema.safeParse({ dia: new URL(req.url).searchParams.get("dia") ?? undefined });
  if (!parsed.success) return fail("validation_failed", "Query inválida.", 422, { details: parsed.error.flatten().fieldErrors as Record<string, unknown>, requestId });
  const dia = parsed.data.dia ?? hojeEmSP();

  const admin = createAdminClient();
  const [{ data: sessoes, error: e1 }, { data: politicas, error: e2 }] = await Promise.all([
    admin.from("channel_sessions").select("id, display_name, phone_number").eq("organization_id", orgId).is("archived_at", null),
    admin.from("channel_routing_policies").select("channel_session_id, default_assignee_user_id").eq("organization_id", orgId),
  ]);
  if (e1 || e2) return fail("internal_error", (e1 ?? e2)!.message, 500, { requestId });
  const dono = new Map<string, string>();
  for (const p of politicas ?? []) if (p.default_assignee_user_id) dono.set(p.channel_session_id as string, p.default_assignee_user_id as string);
  const visiveis = (sessoes ?? []).filter((s) => dono.has(s.id as string) && (veTodos || dono.get(s.id as string) === usuarioId));
  const idsSessoes = visiveis.map((s) => s.id as string);

  const carga = await carregarFollows(admin, { orgId, dia, idsSessoes });
  if (!carga.ok) return fail("internal_error", carga.erro, 500, { requestId });
  const { filas, contatos } = carga.dados;

  const idsVendedores = [...new Set(idsSessoes.map((id) => dono.get(id)!))];
  const nomes = new Map<string, string>();
  await Promise.all(
    idsVendedores.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      const u = data?.user;
      nomes.set(id, (u?.user_metadata?.full_name as string | undefined) ?? u?.email ?? "Sem nome");
    }),
  );

  const vendedores = idsVendedores.map((userId) => {
    const numeros = visiveis.filter((s) => dono.get(s.id as string) === userId);
    const itens = numeros.flatMap((s) => (filas.get(s.id as string)?.itens ?? []).map((i) => ({
      ...i,
      numero: String(s.phone_number ?? "").replace(/\D/g, "").slice(-4),
      contato: i.contact_id ? contatos.get(i.contact_id) ?? null : null,
    })));
    const contagemDe = (id: string) => filas.get(id)?.contagem;
    const soma = (campo: keyof NonNullable<ReturnType<typeof contagemDe>>) => numeros.reduce((t, s) => t + (contagemDe(s.id as string)?.[campo] ?? 0), 0);
    const ordem = (a: { esperando_desde: string }, b: { esperando_desde: string }) => a.esperando_desde.localeCompare(b.esperando_desde);
    return {
      user_id: userId,
      nome: nomes.get(userId) ?? "Sem nome",
      contagem: { devidos_hoje: soma("devidos_hoje"), feitos_hoje: soma("feitos_hoje"), feitos_sem_resposta: soma("feitos_sem_resposta"), retornos_a_quem_respondeu: soma("retornos_a_quem_respondeu"), respostas_a_follow: soma("respostas_a_follow"), responder_agora: soma("responder_agora") },
      responder_agora: itens.filter((i) => i.toque === "responder_agora").sort(ordem),
      follows: itens.filter((i) => i.toque.startsWith("D+")).sort(ordem),
      encerrar: itens.filter((i) => i.toque === "encerrar").sort(ordem),
      numeros: numeros.map((s) => ({ session_id: s.id as string, final: String(s.phone_number ?? "").replace(/\D/g, "").slice(-4), ...(filas.get(s.id as string)?.contagem ?? {}) })),
    };
  });
  return ok({ dia, vendedores }, { requestId });
}
