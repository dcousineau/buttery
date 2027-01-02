import { AtmosphereGroupsLink } from "./AtmosphereGroupsLink";

/** What creating or converting a household sets up, stated plainly beforehand. */
export function HouseholdAccountDisclosure({ id }: { id: string }) {
  return (
    <div id={id} className="rounded-lg border-2 border-border bg-muted/40 p-3 text-sm text-pretty text-muted-foreground">
      <p className="m-0 font-semibold text-foreground">What a household group account includes</p>
      <ul className="mt-1.5 mb-0 flex list-disc flex-col gap-1 pl-5">
        <li>Buttery hosts the account for your household, and you can move it to another host later.</li>
        <li>Only household members can read its recipes, in Buttery or another app you authorize.</li>
        <li>Recipes are access-controlled, not end-to-end encrypted, so Buttery’s server can read them.</li>
      </ul>
      <p className="mt-2 mb-0">
        <AtmosphereGroupsLink />
      </p>
    </div>
  );
}
