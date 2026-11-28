import { describe, expect, it } from "vitest";

import { calcularFollows, type MensagemFollow } from "@/lib/metrics/follows";

const S = "sessao-1";
const msg = (conv: string, direction: "inbound" | "outbound", t: string, body: string | null = "oi"): MensagemFollow => ({
  conversation_id: conv, channel_session_id: S, contact_id: `c-${conv}`, direction, t, body,
});
const fila = (m: MensagemFollow[], hoje: string, ignorar = new Set<string>()) => calcularFollows(m, hoje, [S], ignorar).get(S)!;

describe("calcularFollows", () => {
  it("coloca em Responder agora quem mandou a última mensagem, mais antigo primeiro", () => {
    const f = fila([
      msg("a", "outbound", "2026-11-25T15:00:00Z"), msg("a", "inbound", "2026-11-27T15:00:00Z", "quanto custa?"),
      msg("b", "outbound", "2026-11-20T15:00:00Z"), msg("b", "inbound", "2026-11-26T15:00:00Z", "tenho interesse"),
    ], "2026-11-28");
    expect(f.itens.map((i) => i.conversation_id)).toEqual(["b", "a"]);
    expect(f.contagem.responder_agora).toBe(2);
  });

  it("deixa de fora mensagem de 1 caractere, spam com preço ou link e agradecimento solto", () => {
    for (const texto of ["?", "Brinco mini libélula - ródio Por apenas R$59,00", "Entendi", "Bom dia", "Aviso Claro: sua linha 44988332934 está bloqueada por falta de recarga"]) {
      expect(fila([msg("a", "outbound", "2026-11-26T15:00:00Z"), msg("a", "inbound", "2026-11-27T15:00:00Z", texto)], "2026-11-28").itens).toHaveLength(0);
    }
    expect(fila([msg("a", "outbound", "2026-11-26T15:00:00Z"), msg("a", "inbound", "2026-11-27T15:00:00Z", "Bom dia, qual o valor?")], "2026-11-28").itens).toHaveLength(1);
  });

  it("marca atrasado o follow devido ontem e some depois de um dia de atraso", () => {
    const a = fila([msg("a", "outbound", "2026-11-25T15:00:00Z")], "2026-11-28").itens[0];
    expect(a?.toque).toBe("D+2");
    expect(a?.atrasado).toBe(true);
    expect(fila([msg("a", "outbound", "2026-11-26T15:00:00Z")], "2026-11-28").itens[0]?.atrasado).toBe(false);
  });

  it("Responder agora olha só os últimos 7 dias", () => {
    expect(fila([msg("a", "outbound", "2026-11-10T15:00:00Z"), msg("a", "inbound", "2026-11-18T15:00:00Z", "oi")], "2026-11-28").itens).toHaveLength(0);
    expect(fila([msg("a", "outbound", "2026-11-10T15:00:00Z"), msg("a", "inbound", "2026-11-22T15:00:00Z", "oi")], "2026-11-28").itens).toHaveLength(1);
  });

  it("deixa de fora recusa e resposta automática", () => {
    const f = fila([
      msg("a", "outbound", "2026-11-25T15:00:00Z"), msg("a", "inbound", "2026-11-27T15:00:00Z", "Não, obrigado"),
      msg("b", "outbound", "2026-11-25T15:00:00Z"), msg("b", "inbound", "2026-11-27T15:00:00Z", "Mensagem automática: fora do horário de atendimento"),
      msg("c", "outbound", "2026-11-25T15:00:00Z"), msg("c", "inbound", "2026-11-27T15:00:00Z", "Olá! A Dra. Giseli agradece seu contato. No momento não consigo responder"),
    ], "2026-11-28");
    expect(f.itens).toHaveLength(0);
  });

  it("marca D+2, D+4 e D+7 pelo dia da 1ª abordagem e avança o toque a cada follow", () => {
    expect(fila([msg("a", "outbound", "2026-11-26T15:00:00Z")], "2026-11-28").itens[0]?.toque).toBe("D+2");
    expect(fila([msg("a", "outbound", "2026-11-27T15:00:00Z")], "2026-11-28").itens).toHaveLength(0);
    expect(fila([msg("a", "outbound", "2026-11-24T15:00:00Z"), msg("a", "outbound", "2026-11-26T15:00:00Z")], "2026-11-28").itens[0]?.toque).toBe("D+4");
    expect(fila([msg("a", "outbound", "2026-11-21T15:00:00Z"), msg("a", "outbound", "2026-11-23T15:00:00Z"), msg("a", "outbound", "2026-11-25T15:00:00Z")], "2026-11-28").itens[0]?.toque).toBe("D+7");
  });

  it("não cobra follow de quem já recebeu mensagem hoje nem de quem respondeu antes", () => {
    expect(fila([msg("a", "outbound", "2026-11-27T15:00:00Z"), msg("a", "outbound", "2026-11-28T14:00:00Z")], "2026-11-28").itens).toHaveLength(0);
    expect(fila([msg("a", "outbound", "2026-11-20T15:00:00Z"), msg("a", "inbound", "2026-11-21T15:00:00Z"), msg("a", "outbound", "2026-11-22T15:00:00Z")], "2026-11-28").itens).toHaveLength(0);
  });

  it("depois do D+7 sem resposta vira sugestão de encerrar", () => {
    const f = fila([msg("a", "outbound", "2026-11-10T15:00:00Z"), msg("a", "outbound", "2026-11-11T15:00:00Z"), msg("a", "outbound", "2026-11-13T15:00:00Z"), msg("a", "outbound", "2026-11-17T15:00:00Z")], "2026-11-28");
    expect(f.itens[0]?.toque).toBe("encerrar");
    expect(f.itens[0]?.sugestao).toContain("Follow up futuro");
  });

  it("conta follows feitos e respostas a follow no dia, sem exigir fila aberta", () => {
    const f = fila([
      msg("a", "outbound", "2026-11-26T15:00:00Z"), msg("a", "outbound", "2026-11-27T14:00:00Z"), msg("a", "inbound", "2026-11-27T16:00:00Z"),
      msg("b", "outbound", "2026-11-27T14:00:00Z"), // 1ª abordagem do dia: não é follow
      msg("c", "outbound", "2026-11-20T14:00:00Z"), msg("c", "inbound", "2026-11-21T14:00:00Z"), msg("c", "outbound", "2026-11-27T13:00:00Z"),
    ], "2026-11-27");
    expect(f.contagem.feitos_hoje).toBe(2);
    expect(f.contagem.respostas_a_follow).toBe(1);
  });

  it("ignora conversas de lead ganho ou perdido", () => {
    expect(fila([msg("a", "outbound", "2026-11-27T15:00:00Z")], "2026-11-28", new Set(["a"])).itens).toHaveLength(0);
  });
});
