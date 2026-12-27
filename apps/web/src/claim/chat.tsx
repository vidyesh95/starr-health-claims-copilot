import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button, inputClass, Notice, Spinner } from "../components/ui.tsx";
import { type ChatAnswer, type ChatCitation, type ClaimDetail, sendChat } from "../lib/api.ts";

export interface ChatEntry {
  question: string;
  reply: ChatAnswer;
}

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
        <button key={i} type="button" onClick={() => open(citation)} className="mx-0.5 rounded bg-accent-soft px-1 text-xs font-semibold text-accent-strong underline">
          {part}
        </button>
      ) : (
        part
      );
    });

  return (
    <div className="space-y-3 p-4">
      <p className="text-muted">Answers come only from this claim's pages and its policy wording. Chat cannot change a decision.</p>
      <ol className="space-y-3" aria-live="polite">
        {history.map((entry, i) => (
          <li key={i} className="border-b border-line pb-3">
            <p className="font-semibold">{entry.question}</p>
            <p className={entry.reply.found ? "whitespace-pre-wrap" : "text-muted"}>{render(entry.reply)}</p>
          </li>
        ))}
      </ol>
      {clause && (
        <Notice>
          <strong>Clause {clause}: </strong>{detail.clauses[clause]}{" "}
          <button type="button" className="underline" onClick={() => setClause(undefined)}>Close</button>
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
          placeholder="Ask about this claim"
          value={question}
          maxLength={1000}
          onChange={(e) => setQuestion(e.target.value)}
          className={`${inputClass} flex-1`}
        />
        <Button type="submit" variant="primary" busy={ask.isPending} disabled={detail.claim.status !== "ready" || question.trim().length < 2}>
          Ask
        </Button>
      </form>
    </div>
  );
}
