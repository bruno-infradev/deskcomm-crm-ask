/**
 * POST /api/v1/social-selling/marcar (fork ASK, Bruno 01/12/2026): o vendedor marca um perfil da busca como "Já abordei" ou
 * "Não é o perfil". O perfil sai da lista e nunca mais volta em busca de ninguém (a busca lê esta tabela junto com a fila).
 * Guarda quem marcou, quando e o motivo. A primeira marcação vale: marcar de novo não troca o motivo.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { isServiceRoleConfigured } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { limparUsername } from "@/lib/social-selling/busca";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const schema = z
  .object({ username: z.string().trim().min(1).max(80), nome: z.string().trim().max(200).default(""), motivo: z.enum(["abordado", "excluido"]) })
  .strict();

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "social_selling" });
  if (!authz.ok) return authz.response;
  if (!isServiceRoleConfigured()) return fail("service_unavailable", "Escrita administrativa não configurada.", 503, { requestId });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Dados inválidos.", 422, { details: parsed.error.flatten().fieldErrors as Record<string, unknown>, requestId });
  const username = limparUsername(parsed.data.username);
  if (!username) return fail("validation_failed", "Perfil inválido.", 422, { requestId });
  const { error } = await createAdminClient()
    .from("social_selling_perfis_marcados" as never)
    .upsert({ organization_id: authz.org.orgId, username, user_id: authz.user.id, motivo: parsed.data.motivo, nome: parsed.data.nome } as never, { onConflict: "organization_id,username", ignoreDuplicates: true });
  if (error) return fail("internal_error", (error as { message: string }).message, 500, { requestId });
  return ok({ username, motivo: parsed.data.motivo }, { requestId });
}
