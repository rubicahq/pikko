"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { apiFetch, ApiError } from "@/lib/api";
import { Description as DialogDescription } from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import Link from "next/link";

type PaymentCheck = {
  order_id: string;
  order_number: string;
  order_url: string;
  pikko_status: string;
  doku_status?: string;
  checked_at: string;
  verification: string;
  explanation: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  paymentCheck?: PaymentCheck;
};

type ChatResponse = {
  message: { role: string; content: string };
  tool_results?: Array<{ name: string; ok: boolean; result?: PaymentCheck }>;
};

const QUICK_PROMPTS = [
  "Berapa order yang belum dibayar?",
  "Cek pembayaran DOKU order PK-20261202-0002",
  "Nomor invoice DOKU order PK-20261202-0002",
  "Tampilkan produk toko",
];

function ConnieAnswer({ content }: { content: string }) {
  return (
    <div className="min-w-0 text-sm leading-6 [overflow-wrap:anywhere]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
          h1: ({ children }) => <h3 className="mb-2 mt-4 text-base font-semibold first:mt-0">{children}</h3>,
          h2: ({ children }) => <h3 className="mb-2 mt-4 text-base font-semibold first:mt-0">{children}</h3>,
          h3: ({ children }) => <h3 className="mb-2 mt-4 text-sm font-semibold first:mt-0">{children}</h3>,
          ul: ({ children }) => <ul className="mb-3 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>,
          ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>,
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-brand pl-3 text-foreground-secondary">{children}</blockquote>,
          code: ({ children, className }) => <code className={cn("rounded bg-background/80 px-1 py-0.5 text-[0.9em]", className)}>{children}</code>,
          pre: ({ children }) => <pre className="mb-3 overflow-x-auto rounded-md bg-background p-3 text-xs">{children}</pre>,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-accessible-dark underline underline-offset-2">{children}</a>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export function ConniePanel({
  storeId,
  triggerClassName,
}: {
  storeId: string;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setError(null);
    setInput("");
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(nextMessages);
    setBusy(true);
    try {
      const data = await apiFetch<ChatResponse>(
        `/api/v1/stores/${storeId}/connie/chat`,
        {
          method: "POST",
          body: {
            messages: nextMessages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
          },
        },
      );
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.message?.content || "…",
          paymentCheck: data.tool_results?.find((r) => r.name === "check_doku_payment" && r.ok)?.result,
        },
      ]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Connie chat failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-9 max-w-[11rem] items-center gap-1.5 rounded-md bg-warm-feature px-2.5",
            "text-sm font-medium text-foreground hover:brightness-[0.98]",
            triggerClassName,
          )}
          aria-label="Ask Connie AI"
          title="Ask Connie AI"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
          <span className="truncate">Ask Connie AI</span>
        </button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="h-dvh w-[min(100%,36rem)]"
      >
        <SheetHeader className="shrink-0">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand" strokeWidth={1.75} />
            Ask Connie
          </SheetTitle>
          <DialogDescription className="mt-1 text-sm text-foreground-secondary">
            Tanya Connie tentang pesanan, produk, atau operasional toko.
          </DialogDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          {messages.length === 0 ? (
            <div className="shrink-0 px-4 pt-5">
              <p className="mb-2 text-xs font-medium text-foreground-muted">Coba tanyakan</p>
              <div className="flex flex-wrap gap-2">
                {QUICK_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={busy}
                    onClick={() => send(p)}
                    className="rounded-full border border-border bg-background px-3 py-1.5 text-left text-xs leading-5 text-foreground-secondary transition-colors hover:border-brand/50 hover:bg-warm-feature"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.map((m, i) => (
              <div
                key={`${m.role}-${i}`}
                className={cn(
                  "min-w-0 rounded-xl px-4 py-3 text-sm [overflow-wrap:anywhere]",
                  m.role === "user"
                    ? "ml-10 bg-ink text-foreground-inverse"
                    : "mr-4 border border-border bg-warm-feature text-foreground",
                )}
              >
                {m.role === "assistant" ? <ConnieAnswer content={m.content} /> : <p className="whitespace-pre-wrap leading-6">{m.content}</p>}
                {m.paymentCheck ? (
                  <div className="mt-4 rounded-lg border border-border bg-background p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{m.paymentCheck.order_number}</span>
                      <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", m.paymentCheck.verification === "confirmed" ? "bg-success/10 text-success" : "bg-warning/10 text-warning")}>{m.paymentCheck.verification === "confirmed" ? "Terverifikasi" : "Belum terverifikasi"}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-secondary">
                      <span>Pikko: <strong className="text-foreground">{m.paymentCheck.pikko_status}</strong></span>
                      <span>DOKU: <strong className="text-foreground">{m.paymentCheck.doku_status || "Belum tersedia"}</strong></span>
                    </div>
                    <Link href={m.paymentCheck.order_url} className="mt-3 inline-block text-xs font-semibold text-brand-accessible-dark underline underline-offset-2">Buka detail order</Link>
                  </div>
                ) : null}
              </div>
            ))}
            {busy ? (
              <div className="flex items-center gap-2 text-sm text-foreground-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                Connie sedang memeriksa…
              </div>
            ) : null}
            <div ref={bottomRef} />
          </div>

          {error ? (
            <p className="px-4 text-sm text-error" role="alert">
              {error}
            </p>
          ) : null}

          <form
            className="flex shrink-0 items-center gap-2 border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Tanya tentang order atau pembayaran…"
              disabled={busy}
              className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            />
            <Button type="submit" size="sm" disabled={busy || !input.trim()} aria-label="Kirim pesan">
              <ArrowUp className="h-4 w-4" />
            </Button>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  );
}
