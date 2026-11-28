import type { Metadata } from "next";
import { requireAuth } from "@/lib/auth/server";

import { FollowsClient } from "./_components/FollowsClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Follow de hoje" };

export default async function FollowsPage() {
  await requireAuth();
  return (
    <div className="flex h-full flex-col gap-6 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Follow de hoje</h1>
        <p className="text-sm text-muted-foreground">
          Primeiro quem respondeu e está sem retorno, depois os follows D+2, D+4 e D+7 do dia. O CRM não envia nada: você manda a mensagem à mão e nada muda de etapa sozinho.
        </p>
      </header>
      <FollowsClient />
    </div>
  );
}
