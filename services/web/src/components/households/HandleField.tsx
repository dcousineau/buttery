import { useId } from "react";
import { CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { Field, FieldDescription, FieldLabel } from "#/components/ui/field";
import { Input } from "#/components/ui/input";
import type { HandlePick } from "./use-handle-pick";

/** The handle of a household's account, with what it will look like and whether it is free. */
export function HandleField({ pick, size }: { pick: HandlePick; size?: "lg" }) {
  const id = useId();
  const { label, domain, problem, status, insteadOf } = pick;
  const invalid = problem !== null || status === "taken";

  return (
    <Field data-invalid={invalid ? true : undefined}>
      <FieldLabel htmlFor={id}>Groups handle</FieldLabel>
      <Input
        ref={pick.inputRef}
        id={id}
        type="text"
        size={size}
        value={label}
        onChange={(e) => pick.edit(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid ? true : undefined}
        aria-required="true"
        aria-describedby={`${label ? `${id}-preview ` : ""}${id}-status ${id}-note`}
      />
      <div className="flex flex-col gap-1 text-sm">
        {label ? (
          <p id={`${id}-preview`} data-slot="handle-preview" className="m-0 font-semibold break-all text-foreground">
            @{label}
            {domain}
          </p>
        ) : null}
        {/* Always here, so that a screen reader hears it change. "Checking…" is outside it: hearing that on every pause would be noise. */}
        <p id={`${id}-status`} role="status" className="m-0 flex items-start gap-1.5 empty:hidden [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:flex-none">
          {problem ? (
            <>
              <CircleX aria-hidden="true" />
              {problem}
            </>
          ) : status === "free" ? (
            <>
              <CircleCheck aria-hidden="true" />
              {insteadOf ? `Available. “${insteadOf}” was taken, so this is close to it.` : "Available"}
            </>
          ) : status === "taken" ? (
            <>
              <CircleX aria-hidden="true" />
              Taken. Pick another one.
            </>
          ) : status === "unknown" ? (
            <>
              <CircleAlert aria-hidden="true" />
              Couldn’t check whether it’s free. You can still go on.
            </>
          ) : null}
        </p>
        {label && !problem && !status ? (
          <p aria-hidden="true" className="m-0 text-muted-foreground">
            Checking…
          </p>
        ) : null}
      </div>
      <FieldDescription id={`${id}-note`}>What the household’s own account is called. You can’t change it yet.</FieldDescription>
    </Field>
  );
}
