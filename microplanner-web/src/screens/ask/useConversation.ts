// The conversation about one plan: questions, answers and the changes made from it. It lives with the button in the
// header, so closing the panel loses nothing, not even a question that is still being answered.

import { useRef, useState } from "react";
import { api } from "../../api/client";
import type { Microplan, Proposal, TotalChange } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import {
  afterMaking,
  afterUndoing,
  asTurns,
  figuresOf,
  fits,
  NOTHING_DECIDED,
  type Decisions,
  type Exchange,
} from "../../lib/chat";

const CHANGED_SINCE = "This figure was changed in the meantime. Ask again to see it with the numbers of today.";
const TAKEN_BACK = "Taken back in the conversation";

export type Conversation = ReturnType<typeof useConversation>;

export function useConversation(plan: Microplan, onChange: () => Promise<void>) {
  const currency = useCurrency();
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [decisions, setDecisions] = useState<Decisions>(NOTHING_DECIDED);
  const [realTotals, setRealTotals] = useState<Record<string, TotalChange[]>>({}); // after a change was made
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const asking = useRef(0); // the answer to a question that was stopped is not shown

  const ask = async (question: string) => {
    const mine = ++asking.current;
    const basis = decisions.made;
    setWaiting(question);
    setError(null);
    try {
      const answer = await api.ask(plan.id, question, asTurns(exchanges, decisions, currency));
      if (mine === asking.current) setExchanges((all) => [...all, { question, answer, basis }]);
    } catch (e) {
      if (mine !== asking.current) return;
      setError(e);
      giveBack(question);
    } finally {
      if (mine === asking.current) setWaiting(null);
    }
  };

  /** Into the field again, to send once more, unless something else was typed there. */
  const giveBack = (question: string) => setDraft((now) => now || question);

  const stop = () => {
    asking.current += 1;
    if (waiting) giveBack(waiting);
    setWaiting(null);
  };

  const startOver = () => {
    asking.current += 1;
    setExchanges([]);
    setDecisions(NOTHING_DECIDED);
    setWaiting(null);
    setError(null);
  };

  const make = async (id: string, question: string, proposal: Proposal): Promise<void> => {
    if (!fits(await api.rates(plan.id), proposal, "before")) throw new Error(CHANGED_SINCE);
    const totals = await api.applyRates(plan.id, figuresOf(proposal, "value"), question);
    setDecisions((now) => afterMaking(id, now));
    setRealTotals((all) => ({ ...all, [id]: totals }));
    await onChange();
  };

  const undo = async (id: string, proposal: Proposal): Promise<void> => {
    if (!fits(await api.rates(plan.id), proposal, "value")) throw new Error(CHANGED_SINCE);
    await api.applyRates(plan.id, figuresOf(proposal, "undo"), TAKEN_BACK);
    setDecisions((now) => afterUndoing(id, now));
    await onChange();
  };

  return { exchanges, decisions, realTotals, draft, setDraft, waiting, error, ask, stop, startOver, make, undo };
}
