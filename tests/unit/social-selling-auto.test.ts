import { describe, expect, it } from "vitest";

import { contarSocial, type MensagemSocial } from "@/lib/metrics/social-selling-auto";

const m = (conversation_id: string, direction: "inbound" | "outbound", t: string, body = "oi", sent_by_user_id: string | null = null): MensagemSocial => ({ conversation_id, direction, t, body, sent_by_user_id });

describe("contarSocial", () => {
  it("conta DMs, respostas e WhatsApp por dia de São Paulo e por vendedor", () => {
    const r = contarSocial(
      [
        m("a", "outbound", "2026-11-27T13:00:00Z", "oi", "v1"),
        m("a", "inbound", "2026-11-27T14:00:00Z", "quero saber mais"),
        m("a", "outbound", "2026-11-27T15:00:00Z", "chama aqui https://wa.me/5511999999999", "v1"),
        m("b", "outbound", "2026-11-27T13:00:00Z"),
        m("c", "inbound", "2026-11-27T13:00:00Z", "oi, me chama no 11 98888-7777"),
      ],
      new Map([["b", "v2"]]),
      ["2026-11-27", "2026-11-28"],
    );
    const dia = r.get("2026-11-27")!;
    expect(dia.total).toEqual({ dms_enviadas: 2, respostas: 1, whatsapp: 2 });
    expect(dia.por_vendedor.get("v1")).toEqual({ dms_enviadas: 1, respostas: 1, whatsapp: 1 });
    expect(dia.por_vendedor.get("v2")).toEqual({ dms_enviadas: 1, respostas: 0, whatsapp: 0 });
    expect(r.get("2026-11-28")!.total).toEqual({ dms_enviadas: 0, respostas: 0, whatsapp: 0 });
  });

  it("não conta resposta de quem nunca recebeu mensagem nossa e usa o fuso de São Paulo", () => {
    const r = contarSocial([m("x", "inbound", "2026-11-28T01:30:00Z"), m("y", "outbound", "2026-11-28T02:00:00Z")], new Map(), ["2026-11-27", "2026-11-28"]);
    expect(r.get("2026-11-27")!.total).toEqual({ dms_enviadas: 1, respostas: 0, whatsapp: 0 });
    expect(r.get("2026-11-28")!.total).toEqual({ dms_enviadas: 0, respostas: 0, whatsapp: 0 });
  });
});
