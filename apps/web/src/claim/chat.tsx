import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button, cn, inputClass, Notice, Spinner } from "../components/ui.tsx";
import { type ChatAnswer, type ChatCitation, type ClaimDetail, sendChat } from "../lib/api.ts";

export interface ChatEntry {
  question: string;
  reply: ChatAnswer;
}

const examples = ["Why is the amount lower than the bill?", "What treatment was given?", "How long was the patient in hospital?"];

interface Props {
  detail: ClaimDetail;
  history: ChatEntry[];
  onAnswer: (entry: ChatEntry) => void;
  onPage: (fileId: string, pageNumber: number) => void;
}

export function Chat({ detail, history, onAnswer, onPage }: Props) {
  const [question, setQuestion] = useState("");
  const [clause, setClause] = useState<string>();
  const ask = useMutation({
    mutationFn: (text: string) => sendChat(detail.claim.id, text),
    onSuccess: (reply, text) => {
      onAnswer({ question: text, reply });
      setQuestion("");
    },
  });

  const open = (citation: ChatCitation) =>
    citation.kind === "page" ? onPage(citation.fileId!, citation.pageNumber!) : setClause(citation.clause);

  const render = ({ answer, citations }: ChatAnswer) =>
    answer.split(/(\[(?:Page|Clause) [\d.]+\])/).map((part, i) => {
      const citation = citations.find((c) => c.marker === part);
      return citation ? (
        <button key={i} type="button" onClick={() => open(citation)} className="mx-0.5 rounded-full bg-accent-soft px-2 py-0.5 text-sm font-semibold text-accent-strong underline underline-offset-2">
          {part}
        </button>
      ) : (
        part
      );
    });

  return (
    <div className="space-y-5 px-4 py-6 sm:px-6">
      <div>
        <h2 className="text-lg font-semibold">Ask about this claim</h2>
        <p className="text-muted">Answers come only from these papers and the policy. Asking never changes the claim.</p>
      </div>
      {history.length === 0 && !ask.isPending && (
        <div className="flex flex-wrap gap-2">
          {examples.map((text) => (
            <Button key={text} className="h-auto min-h-11 py-2 whitespace-normal" disabled={detail.claim.status !== "ready"} onClick={() => ask.mutate(text)}>{text}</Button>
          ))}
        </div>
      )}
      <ol className="space-y-3" aria-live="polite">
        {history.map((entry, i) => (
          <li key={i} className="border-b border-line pb-4">
            <p className="font-semibold">{entry.question}</p>
            <p className={entry.reply.found ? "whitespace-pre-wrap" : "text-muted"}>{render(entry.reply)}</p>
          </li>
        ))}
      </ol>
      {clause && (
        <Notice>
          <strong>Clause {clause}: </strong>{detail.clauses[clause]}{" "}
          <button type="button" className="rounded px-2 py-1 font-semibold underline" onClick={() => setClause(undefined)}>Close</button>
        </Notice>
      )}
      {ask.isPending && <p role="status" className="flex items-center gap-2 text-muted"><Spinner /> Reading the claim</p>}
      {ask.isError && <Notice tone="bad">{ask.error.message}</Notice>}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim()) ask.mutate(question.trim());
        }}
      >
        <input
          aria-label="Question about this claim"
          placeholder="Type your question"
          value={question}
          maxLength={1000}
          onChange={(e) => setQuestion(e.target.value)}
          className={cn(inputClass, "min-w-0 flex-1 rounded-full placeholder:text-muted")}
        />
        <Button type="submit" variant="primary" className="h-12" busy={ask.isPending} disabled={detail.claim.status !== "ready" || question.trim().length < 2}>
          Ask
        </Button>
      </form>
    </div>
  );
}
