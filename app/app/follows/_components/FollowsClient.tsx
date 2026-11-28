"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const ATUALIZAR_A_CADA_MS = 60 * 1000;

interface Item {
  conversation_id: string;
  toque: "responder_agora" | "D+2" | "D+4" | "D+7" | "encerrar";
  dias_desde_abordagem: number | null;
  esperando_desde: string;
  previa: string | null;
  sugestao?: string;
  atrasado?: boolean;
  numero: string;
  contato: { nome: string; telefone: string | null } | null;
}
interface Contagem {
  devidos_hoje: number;
  feitos_hoje: number;
  feitos_sem_resposta: number;
  retornos_a_quem_respondeu: number;
  respostas_a_follow: number;
  responder_agora: number;
  sem_retorno_mais_1h: number;
  atrasados: number;
}
interface Vendedor {
  user_id: string;
  nome: string;
  contagem: Contagem;
  responder_agora: Item[];
  follows: Item[];
  encerrar: Item[];
}
interface Resposta {
  dia: string;
  vendedores: Vendedor[];
}

const MS_POR_HORA = 60 * 60 * 1000;
const HORAS_POR_DIA = 24;
function ha(iso: string): string {
  const horas = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / MS_POR_HORA));
  return horas < HORAS_POR_DIA ? `há ${horas} h` : `há ${Math.floor(horas / HORAS_POR_DIA)} d`;
}

function Linha({ item }: { item: Item }) {
  const base = item.toque === "responder_agora" ? "Responder agora" : item.toque === "encerrar" ? "Encerrar" : item.toque;
  const rotulo = item.atrasado ? `${base} · atrasado` : base;
  return (
    <li className="flex flex-col gap-0.5 border-t py-2 text-sm" data-testid={`follow-${item.toque}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link href={`/app/inbox?conversation=${item.conversation_id}`} className="font-medium underline-offset-2 hover:underline">
          {item.contato?.nome ?? "Sem nome"}
        </Link>
        <span className="text-xs text-muted-foreground">
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">{rotulo}</span> · número final {item.numero} · {ha(item.esperando_desde)}
          {item.dias_desde_abordagem !== null ? ` · abordado há ${item.dias_desde_abordagem} d` : ""}
        </span>
      </div>
      {item.previa ? <p className="text-muted-foreground">{item.previa}</p> : null}
      {item.sugestao ? <p className="text-xs text-muted-foreground">{item.sugestao}</p> : null}
    </li>
  );
}

function Bloco({ titulo, itens }: { titulo: string; itens: Item[] }) {
  if (itens.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{titulo} ({itens.length})</h3>
      <ul>{itens.map((i) => <Linha key={`${i.conversation_id}-${i.toque}`} item={i} />)}</ul>
    </section>
  );
}

export function FollowsClient() {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await fetch("/api/v1/metrics/follows", { cache: "no-store" });
      const j = (await r.json()) as { ok?: boolean; data?: Resposta; error?: { message?: string } };
      if (!r.ok || !j.data) throw new Error(j.error?.message ?? "Falha ao carregar");
      setDados(j.data);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar");
    }
  }, []);

  useEffect(() => {
    void carregar();
    const id = setInterval(() => void carregar(), ATUALIZAR_A_CADA_MS);
    return () => clearInterval(id);
  }, [carregar]);

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!dados) return <Skeleton className="h-40 w-full" />;
  if (dados.vendedores.length === 0) return <p className="text-sm text-muted-foreground">Nenhum número com responsável.</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {dados.vendedores.map((v) => (
        <Card key={v.user_id} data-testid={`fila-${v.nome}`}>
          <CardHeader>
            <CardTitle>{v.nome}</CardTitle>
            <p className="text-xs text-muted-foreground tabular-nums" data-testid="contador-follows">
              Responder agora: {v.contagem.responder_agora} · Follows devidos: {v.contagem.devidos_hoje} ({v.contagem.atrasados} atrasados) · Feitos hoje: {v.contagem.feitos_hoje} ({v.contagem.feitos_sem_resposta} insistências, {v.contagem.retornos_a_quem_respondeu} retornos) · Respostas a follow: {v.contagem.respostas_a_follow}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Bloco titulo="Responder agora" itens={v.responder_agora} />
            <Bloco titulo="Follows de hoje" itens={v.follows} />
            <Bloco titulo="Depois do D+7: Follow up futuro ou Perdido?" itens={v.encerrar} />
            {v.responder_agora.length + v.follows.length + v.encerrar.length === 0 ? <p className="text-sm text-muted-foreground">Fila em dia.</p> : null}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
