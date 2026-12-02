"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, RotateCcw, Sparkles, Wrench } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { hqFetch } from "@/lib/hq-api";

type ToolTrace = { source: "Pikko MCP" | "DOKU MCP"; name: string; status: "success" | "error"; detail?: string };
type Turn = { question: string; reply: string; trace: ToolTrace[]; mode: string };
type ChatReply = { reply: string; trace: ToolTrace[]; mode: string; ai_configured: boolean; store: string };

const prompts = [
  "Tampilkan order JastiKicks yang belum dibayar",
  "Nomor invoice DOKU order PK-20261202-0002?",
  "Cek pembayaran DOKU order PK-20261202-0002",
  "Produk apa saja yang tersedia?",
];

export default function BTSConniePage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns, busy]);

  async function send(text = input) {
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setError("");
    setInput("");
    try {
      const messages = turns.flatMap((turn) => [
        { role: "user", content: turn.question },
        { role: "assistant", content: turn.reply },
      ]).slice(-10);
      const result = await hqFetch<ChatReply>("/bts-connie/chat", {
        method: "POST",
        body: { messages: [...messages, { role: "user", content: question }] },
      });
      setTurns((current) => [...current, { question, reply: result.reply, trace: result.trace || [], mode: result.mode }]);
    } catch (cause) {
      setInput(question);
      setError(cause instanceof Error ? cause.message : "Connie belum dapat menjawab.");
    } finally { setBusy(false); }
  }

  const events = turns.flatMap((turn, index) => turn.trace.map((trace) => ({ ...trace, turn: index + 1 })));

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-foreground-secondary">Behind the scenes</p><h1 className="flex items-center gap-2 text-2xl font-medium"><Sparkles className="h-6 w-6 text-brand" /> BTS Connie</h1><p className="mt-1 text-sm text-foreground-secondary">Tanya Connie, lalu lihat MCP tool yang benar-benar dipanggil.</p></div>
      <div className="flex items-center gap-2"><span className="rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium">Store: JastiKicks</span><span className="rounded-full bg-success/10 px-3 py-1.5 text-xs font-medium text-success">Live · baca saja</span></div>
    </div>

    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
      <section className="flex min-h-[600px] flex-col overflow-hidden rounded-xl border border-border bg-white" aria-label="Simulasi chat Connie">
        <div className="flex items-center justify-between border-b border-border px-4 py-3"><div><h2 className="font-medium">Connie · JastiKicks</h2><p className="text-xs text-foreground-secondary">Percakapan merchant, toko demo tetap</p></div><button type="button" onClick={() => { setTurns([]); setInput(""); setError(""); }} className="inline-flex items-center gap-1 text-xs text-foreground-secondary hover:text-foreground"><RotateCcw className="h-3.5 w-3.5" /> Mulai lagi</button></div>
        <div className="min-h-[440px] flex-1 space-y-4 overflow-y-auto bg-background-subtle p-4">
          {turns.length === 0 ? <div className="rounded-xl border border-border bg-white p-4 text-sm"><p className="font-medium">Halo, saya Connie.</p><p className="mt-1 text-foreground-secondary">Coba tanyakan order, produk, invoice, atau status pembayaran DOKU JastiKicks.</p><div className="mt-4 flex flex-wrap gap-2">{prompts.map((prompt) => <button key={prompt} type="button" onClick={() => void send(prompt)} className="rounded-full border border-border px-3 py-1.5 text-left text-xs hover:border-foreground">{prompt}</button>)}</div></div> : null}
          {turns.map((turn, index) => <div key={index} className="space-y-3"><div className="ml-10 rounded-xl bg-foreground p-3 text-sm text-background">{turn.question}</div><div className="mr-5 rounded-xl border border-border bg-white p-3 text-sm leading-6"><ReactMarkdown remarkPlugins={[remarkGfm]}>{turn.reply}</ReactMarkdown><p className="mt-3 border-t border-border pt-2 text-[11px] text-foreground-secondary">{turn.trace.length ? `${turn.trace.length} MCP event · ${turn.mode}` : `Tidak ada tool dipanggil · ${turn.mode}`}</p></div></div>)}
          {busy ? <p className="rounded-xl bg-white p-3 text-sm text-foreground-secondary">Connie sedang berpikir dan memeriksa tool…</p> : null}
          {error ? <p role="alert" className="rounded-xl bg-error/5 p-3 text-sm text-error">{error}</p> : null}
          <div ref={bottomRef} />
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="flex gap-2 border-t border-border p-3"><input aria-label="Tanya Connie" value={input} onChange={(event) => setInput(event.target.value)} maxLength={1500} placeholder="Tanya tentang JastiKicks…" className="min-w-0 flex-1 rounded-lg border border-border px-3 py-2.5 text-sm outline-none focus:border-foreground" /><button type="submit" disabled={busy || !input.trim()} aria-label="Kirim pertanyaan" className="rounded-lg bg-foreground px-3 text-background disabled:opacity-50"><ArrowUp className="h-4 w-4" /></button></form>
      </section>

      <aside className="min-h-[600px] overflow-hidden rounded-xl border border-border bg-white" aria-label="Jejak MCP tool">
        <div className="border-b border-border px-4 py-3"><h2 className="flex items-center gap-2 font-medium"><Wrench className="h-4 w-4" /> Jejak MCP tool</h2><p className="mt-1 text-xs text-foreground-secondary">Hanya panggilan yang benar-benar dieksekusi. Tanpa credential atau payload pelanggan.</p></div>
        <div className="space-y-3 p-4">
          {events.length === 0 ? <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-foreground-secondary">Jejak tool akan muncul setelah Connie memakai MCP.</div> : null}
          {events.map((event, index) => <div key={`${event.turn}-${index}`} className="rounded-lg border border-border p-3"><div className="flex items-center justify-between gap-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${event.source === "DOKU MCP" ? "bg-blue-50 text-blue-700" : "bg-orange-50 text-orange-700"}`}>{event.source}</span><span className="text-[11px] text-foreground-secondary">Pesan {event.turn}</span></div><p className="mt-2 break-all font-mono text-xs font-medium">{event.name}</p><p className={`mt-2 text-xs ${event.status === "success" ? "text-success" : "text-error"}`}>{event.status === "success" ? "Berhasil" : "Gagal"}{event.detail ? ` · ${event.detail}` : ""}</p></div>)}
        </div>
        <div className="border-t border-border p-4 text-xs leading-5 text-foreground-secondary">Pikko MCP membaca data toko. DOKU MCP muncul hanya ketika Connie benar-benar melakukan inquiry pembayaran ke DOKU. Simulator ini tidak membuat atau mengubah data.</div>
      </aside>
    </div>
  </div>;
}
