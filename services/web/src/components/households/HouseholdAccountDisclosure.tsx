/** What creating a household sets up, said before it happens. */
export function HouseholdAccountDisclosure({ id }: { id: string }) {
  return (
    <div id={id} className="rounded-lg border-2 border-border bg-muted/40 p-3 text-sm text-pretty text-muted-foreground">
      <p className="m-0 font-semibold text-foreground">Your household gets its own account</p>
      <ul className="mt-1.5 mb-0 flex list-disc flex-col gap-1 pl-5">
        <li>Buttery hosts it. What it holds belongs to the household, not to any one person.</li>
        <li>Only people in the household can read it, through Buttery or another app they allow.</li>
        <li>It’s private but not encrypted, so whoever runs the server — here, Buttery — could read it too.</li>
        <li>The household can move its account to another host later.</li>
      </ul>
    </div>
  );
}
