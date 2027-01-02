import { useEffect, useRef, useState } from "react";
import { type HandleCheck, checkHouseholdHandle, getHandleDomain } from "#/lib/api";
import { handleProblem, normalizeHandleLabel, suggestHandleLabel } from "#/lib/household-handle";

const DEBOUNCE_MS = 400;

/** The last answer from the host. `result` is null when it could not be asked. */
interface Answer {
  asked: string;
  following: boolean;
  result: HandleCheck | null;
}

export type HandlePick = ReturnType<typeof useHandlePick>;

/**
 * Picking a household's handle. It follows the household's name, taking the nearest
 * free handle, until the person edits it; from then on it is theirs.
 *
 * `initial` is a handle picked earlier, before a trip through re-authorization.
 * `householdId` is the household being converted, when it is not a new one.
 */
export function useHandlePick({ name, initial, householdId }: { name: string; initial?: string; householdId?: string }) {
  const [typed, setTyped] = useState<string | null>(initial ?? null);
  const [domain, setDomain] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const following = typed === null;
  const asking = typed ?? suggestHandleLabel(name);
  const problem = following && asking === "" ? null : handleProblem(asking);
  const settled = answer?.asked === asking && answer.following === following ? answer : null;
  const label = (following && settled?.result?.label) || asking;

  async function ask(): Promise<Answer> {
    const turn = ++latest.current;
    const result = await checkHouseholdHandle({ handle: asking, orSimilar: following, householdId }).catch(() => null);
    const answered = { asked: asking, following, result };
    if (turn === latest.current) {
      setAnswer(answered);
      if (result) setDomain(result.domain);
    }
    return answered;
  }

  // A form that cannot reach the host says so when it checks; the preview only goes without its suffix.
  useEffect(() => {
    getHandleDomain().then(setDomain, () => {});
  }, []);

  useEffect(() => {
    if (asking === "" || problem) return;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `ask` is new on every render, and only these change what it asks
    const timer = setTimeout(() => void ask(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [asking, following]);

  return {
    label,
    domain,
    problem,
    inputRef,
    /** What is known about `label`: null while there is nothing to say yet. */
    status: settled && (settled.result === null ? "unknown" : settled.result.available ? "free" : "taken"),
    /** The handle the name would have given, when that was taken and this is the nearest free one. */
    insteadOf: following && label !== asking ? asking : null,
    edit: (value: string) => setTyped(normalizeHandleLabel(value)),

    /** The handle to submit, checked now if it has not been. Null, with focus on the field, when it can't be used. */
    async confirm(): Promise<string | null> {
      const { result } = problem || asking === "" ? { result: { available: false, label } } : (settled ?? (await ask()));
      // Not reachable: submit anyway, and let the real thing say what is wrong.
      if (result === null) return label;
      if (result.available) return result.label;
      inputRef.current?.focus();
      return null;
    },
    /** Follow the name again, as a fresh form does. */
    reset: () => setTyped(null),
    /** The server refused `refused` as taken. Keep it in the field, marked so. */
    refused(refused: string) {
      latest.current++;
      setTyped(refused);
      setAnswer({ asked: refused, following: false, result: { label: refused, domain, available: false } });
      inputRef.current?.focus();
    },
  };
}
