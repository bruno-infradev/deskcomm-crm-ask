"use client";

import { useEffect, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface Contagem { dms_enviadas: number; respostas: number; whatsapp: number }
interface Resposta {
  conectado: boolean;
  canais?: string[];
  nomes: Record<string, string>;
  dias: { dia: string; total: Contagem; por_vendedor: Record<string, Contagem> }[];
}

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const rotuloDia = (iso: string) => `${DIAS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Contagem automática das DMs do Instagram conectado (T-20261128-004): vem das mensagens do CRM, sem lançamento manual. */
export function AutomaticoCard({ dia }: { dia: string }) {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/v1/social-selling/automatico?dia=${dia}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Não consegui carregar.");
        if (vivo) setDados(j.data as Resposta);
      })
      .catch((e: unknown) => vivo && setErro(e instanceof Error ? e.message : "Não consegui carregar."));
    return () => { vivo = false; };
  }, [dia]);

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!dados || !dados.conectado) return null;
  const vendedores = [...new Set(dados.dias.flatMap((d) => Object.keys(d.por_vendedor)))];
  const nome = (id: string) => (id === "equipe" ? "Sem autor (app do Instagram)" : dados.nomes[id] ?? "Sem nome");
  return (
    <Card data-testid="social-automatico">
      <CardHeader>
        <CardTitle>Contado sozinho no Instagram {dados.canais?.length ? `(${dados.canais.join(", ")})` : ""}</CardTitle>
        <p className="text-xs text-muted-foreground">Pessoas distintas por dia: DMs enviadas, respostas de quem já recebeu mensagem nossa e conversas em que saiu link ou telefone de WhatsApp. O autor é quem enviou pelo CRM ou o responsável da conversa.</p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2 pr-4">Dia</th>
              <th className="px-2 py-2 text-right">DMs enviadas</th>
              <th className="px-2 py-2 text-right">Respostas</th>
              <th className="px-2 py-2 text-right">WhatsApp</th>
              {vendedores.map((id) => <th key={id} className="px-2 py-2 text-right">DMs {nome(id)}</th>)}
            </tr>
          </thead>
          <tbody>
            {dados.dias.map((d) => (
              <tr key={d.dia} className="border-b">
                <td className="py-2 pr-4">{rotuloDia(d.dia)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{d.total.dms_enviadas}</td>
                <td className="px-2 py-2 text-right tabular-nums">{d.total.respostas}</td>
                <td className="px-2 py-2 text-right tabular-nums">{d.total.whatsapp}</td>
                {vendedores.map((id) => <td key={id} className="px-2 py-2 text-right tabular-nums">{d.por_vendedor[id]?.dms_enviadas ?? 0}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
