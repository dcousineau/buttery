import { useEffect, useMemo, useState } from "react";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookOpenText, Check, CircleAlert, Clock, Compass, CookingPot, Eye, Link2, ShoppingBasket, X } from "lucide-react";
import { useAnalytics } from "#/lib/analytics";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Textarea } from "#/components/ui/textarea";
import { Select } from "#/components/ui/select";
import { Separator } from "#/components/ui/separator";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "#/components/ui/accordion";
import { ConfirmDialog } from "#/components/ConfirmDialog";
import { Spinner } from "#/components/ui/spinner";
import { EMPTY_FIELDS, type RecipeFields, fieldsFromRecord, isoToMinutes, recordFromFields } from "#/lib/recipe-form";
import { RECIPE_VOCAB, slugForLabel, slugForToken } from "#/lib/recipe-vocab";
import { useHydratedSession } from "#/lib/auth-client";
import { reconnectAtproto } from "#/lib/atproto-reauth";
import { attributionComplete, buildAttribution } from "#/lib/recipe-attribution";
import { deriveSource } from "#/lib/recipe-provenance";
import { PUBLISH_DISABLED_MESSAGE } from "#/lib/publish-feedback";
import { householdSyncNotice } from "#/lib/household-sync";
import { errorMessage, type FieldIssue, getImportPrefill, type HouseholdSync, keys, type RecipeForEdit, type RecipeRecordInput, saveRecipe, updateRecipe } from "#/lib/api";
import { useRecipesView } from "../context";
import type { RecipeViewData } from "../RecipeView";
import { type EditorMode } from "./LineEditor";
import { IngredientsEditor } from "./IngredientsEditor";
import { InstructionsEditor } from "./InstructionsEditor";
import { AttributionCard } from "./AttributionCard";
import { PreviewDialog } from "./PreviewDialog";
import { DuplicateDialog } from "./DuplicateDialog";
import { PhotoField, type PhotoState, useRecipePhoto } from "./PhotoField";

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
/**
 * Recipe create, import and edit form. Save is gated on attribution; import locks
 * it to the source URL. With `edit` it changes that recipe instead of making one.
 */
export function RecipeForm({
  householdName,
  hasAccount,
  sourceUrl: initialSourceUrl,
  importId,
  edit,
}: {
  householdName: string;
  /** Whether the household has its own account, and so a space for its recipes to live in. */
  hasAccount: boolean;
  sourceUrl: string | null;
  importId?: string | null;
  edit?: RecipeForEdit;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { householdId } = useRouteContext({ from: "/household/recipes" });
  const { posthog } = useAnalytics();
  const { pushToast } = useRecipesView();
  // `handle` is an atproto-plugin column, absent from better-auth's base user type.
  const { data: session } = useHydratedSession() as { data: { user?: { handle?: string | null } } | null };

  // `sourceUrl` null → manual; set → imported (attribution locked). "Start over by
  // hand" drops the lock by clearing this.
  const [sourceUrl, setSourceUrl] = useState<string | null>(initialSourceUrl);
  const imported = sourceUrl != null;

  const [fields, setFields] = useState<RecipeFields>(() => (edit ? fieldsFromRecord(edit.record) : EMPTY_FIELDS));
  const set = <K extends keyof RecipeFields>(key: K) => {
    return (value: RecipeFields[K]) => setFields((prev) => ({ ...prev, [key]: value }));
  };
  const { name, text, ingredients, instructions, keywords, category, calories, protein, fat, carbs, attribution } = fields;
  const [ingMode, setIngMode] = useState<EditorMode>(imported || edit ? "rows" : "paste");
  const [insMode, setInsMode] = useState<EditorMode>(imported || edit ? "rows" : "paste");
  const photo = useRecipePhoto(edit?.imageUrl);
  const { state: photoState, stageRemote } = photo;

  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [pending, setPending] = useState<null | "save" | "publish">(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  // The recipe saved but the PDS refused the write: this account's atproto grant
  // predates the scopes publishing needs, so it has to be re-authorized.
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthPending, setReauthPending] = useState(false);

  const attrDone = imported || attributionComplete(attribution);
  const saveDisabled = !attrDone || photo.busy || pending != null;
  const importHost = imported && sourceUrl ? hostOf(sourceUrl) : null;

  // The scraped recipe is cached server-side and fetched by opaque id, never carried in the URL.
  useEffect(() => {
    if (!importId) return;
    let cancelled = false;
    void (async () => {
      const payload = await getImportPrefill(importId).catch(() => null);
      if (cancelled || !payload) return;
      const r = payload.recipe;
      setSourceUrl(payload.sourceUrl);
      const incoming: Partial<RecipeFields> = {
        name: r.name || undefined,
        text: r.text || undefined,
        ingredients: r.ingredients?.length ? r.ingredients : undefined,
        instructions: r.instructions?.length ? r.instructions : undefined,
        keywords: r.keywords?.length ? r.keywords : undefined,
        prep: isoToMinutes(r.prepTime),
        cook: isoToMinutes(r.cookTime),
        recipeYield: r.recipeYield || undefined,
        cuisine: slugForLabel("cuisine", r.vocab?.cuisine) ?? undefined,
        category: slugForLabel("category", r.vocab?.category) ?? undefined,
        method: slugForLabel("cooking_method", r.vocab?.method) ?? undefined,
        diet: slugForToken("diet", r.suitableForDiet?.[0]) ?? undefined,
        calories: r.nutrition?.calories != null ? String(r.nutrition.calories) : undefined,
        fat: r.nutrition?.fatContent ? String(r.nutrition.fatContent) : undefined,
        protein: r.nutrition?.proteinContent ? String(r.nutrition.proteinContent) : undefined,
        carbs: r.nutrition?.carbohydrateContent ? String(r.nutrition.carbohydrateContent) : undefined,
      };
      // What the page did not say leaves the field as it is.
      setFields((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(incoming).filter(([, value]) => value !== undefined)) }));
      if (incoming.ingredients) setIngMode("rows");
      if (incoming.instructions) setInsMode("rows");
      if (r.imageUrl) void stageRemote(r.imageUrl, hostOf(payload.sourceUrl));
    })();
    return () => {
      cancelled = true;
    };
  }, [importId, stageRemote]);

  function buildRecord(): RecipeRecordInput {
    const record = recordFromFields(fields, edit?.record);
    // The server derives an import's attribution from where it came from.
    return imported ? { ...record, attribution: undefined } : record;
  }

  // The parent layout's query observer stays mounted under this form and won't
  // refetch on its own; `router.invalidate()` would only re-read the cache.
  async function refreshBox() {
    await queryClient.invalidateQueries({ queryKey: keys.household.recipes(householdId) });
  }

  function sayIfHeldBack(sync: HouseholdSync) {
    const notice = householdSyncNotice(sync);
    if (notice) pushToast(notice, { sticky: true });
  }

  function showIssues(found: FieldIssue[]) {
    setIssues(found);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submitEdit({ recipeId, imageUrl }: RecipeForEdit) {
    setPending("save");
    setIssues([]);
    try {
      const image = photoState.status === "ready" ? newPhoto(photoState) : photoState.status === "empty" && imageUrl ? null : undefined;
      const result = await updateRecipe({ recipeId, record: buildRecord(), image });
      if (result.status === "invalid") return showIssues(result.issues);
      posthog.capture("recipe_edited", { recipe_id: recipeId });
      sayIfHeldBack(result.household);
      await Promise.all([refreshBox(), queryClient.invalidateQueries({ queryKey: keys.household.recipe(householdId, recipeId) })]);
      await navigate({ to: "/household/recipes/$id", params: { id: recipeId } });
    } catch (err) {
      showIssues([{ path: "", message: errorMessage(err) }]);
    } finally {
      setPending(null);
    }
  }

  function newPhoto(ready: Extract<PhotoState, { status: "ready" }>) {
    return { uploadId: ready.uploadId, alt: name.trim(), sourceUrl: ready.sourceUrl ?? null };
  }

  async function submit(publish: boolean) {
    setPending(publish ? "publish" : "save");
    setIssues([]);
    try {
      const result = await saveRecipe({
        record: buildRecord(),
        publish,
        sourceUrl,
        image: photoState.status === "ready" ? newPhoto(photoState) : null,
      });
      if (result.status === "invalid") return showIssues(result.issues);
      if (result.status === "duplicate") {
        setDuplicateId(result.existingRecipeId);
        return;
      }
      sayIfHeldBack(result.household);
      if (result.status === "publish_disabled") {
        posthog.capture("recipe_created", { published: false, imported, publish_blocked: true });
        pushToast(PUBLISH_DISABLED_MESSAGE, { variant: "default" });
        await refreshBox();
        await navigate({ to: "/household/recipes/$id", params: { id: result.recipeId } });
        return;
      }
      if (result.status === "reauth_required") {
        // The recipe is saved; only the PDS write was refused. Stay and offer reauth.
        posthog.capture("recipe_created", { published: false, imported, reauth_required: true, missing_scope: result.missingScope });
        setReauthPending(false);
        setNeedsReauth(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
        await refreshBox();
        return;
      }
      posthog.capture("recipe_created", { published: result.published, imported });
      await refreshBox();
      await navigate({ to: "/household/recipes/$id", params: { id: result.recipeId } });
    } catch (err) {
      setIssues([{ path: "", message: String(err instanceof Error ? err.message : err) }]);
    } finally {
      setPending(null);
    }
  }

  async function onReconnect() {
    setReauthPending(true);
    // The recipe is already saved, so come back to the box, not to an
    // empty form.
    const failure = await reconnectAtproto(session?.user?.handle, "/household/recipes");
    // Only reached when the redirect didn't happen.
    if (failure) {
      setReauthPending(false);
      setIssues([{ path: "", message: failure }]);
    }
  }

  const previewData: RecipeViewData = useMemo(() => {
    const built = buildAttribution(attribution);
    const attrUrl = imported ? sourceUrl : ((built?.url as string | undefined) ?? null);
    const source = deriveSource({
      repoHandle: null,
      attrDisplayName: (built?.name as string) ?? (built?.title as string) ?? null,
      attrAuthor: (built?.author as string) ?? null,
      attrPublisher: (built?.publisher as string) ?? null,
      attrUrl: attrUrl,
    });
    return {
      title: name,
      description: text.trim() || null,
      images: photoState.status === "ready" || photoState.status === "saved" ? [{ url: photoState.previewUrl, alt: name }] : [],
      ingredients,
      instructions,
      keywords,
      totalTimeDisplay: null,
      category: RECIPE_VOCAB.category.find((c) => c.slug === category)?.label ?? null,
      source,
      nutrition: {
        calories: calories ? Number(calories) : null,
        protein: protein ? Number(protein) : null,
        carbs: carbs ? Number(carbs) : null,
        fat: fat ? Number(fat) : null,
      },
      serves: null,
    };
  }, [name, text, photoState, ingredients, instructions, keywords, category, calories, protein, fat, carbs, attribution, imported, sourceUrl]);

  const leaveTo = () => navigate(edit ? { to: "/household/recipes/$id", params: { id: edit.recipeId } } : { to: "/household/recipes" });

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex w-full max-w-[72rem] flex-col gap-6 px-4 pt-8 pb-12">
        {/* Header */}
        <header className="flex flex-col items-start">
          <button onClick={leaveTo} className="mb-4 inline-flex min-h-6 items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            {edit ? "Back to the recipe" : "Back to the recipe box"}
          </button>
          <Badge variant="secondary" size="xs" className="mb-3">
            {imported ? (
              <>
                <Link2 className="size-3" aria-hidden="true" />
                Imported from {importHost ?? "the web"}
              </>
            ) : (
              "Entered by hand"
            )}
          </Badge>
          <h1 className="display-title m-0 text-[2.25rem] leading-[1.1]">{edit ? "Edit recipe" : imported ? "Check the import" : "A new recipe"}</h1>
          {imported && !edit && (
            <p className="mt-3 max-w-[38rem] text-base text-muted-foreground text-pretty">
              Review the details below and fix anything that didn't come through. The credit in the rail stays locked to the source URL.
            </p>
          )}
        </header>

        {/* Re-authorization prompt — the recipe is saved, only the PDS write failed. */}
        {needsReauth && (
          <div className="flex items-start gap-3 rounded-lg border-2 border-border bg-card px-3.5 py-3 shadow-(--shadow-pop-sm)">
            <CircleAlert className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="flex flex-col items-start gap-2">
              <div className="text-sm font-semibold text-foreground">Buttery needs new permissions on your Atmosphere account</div>
              <p className="m-0 text-sm text-muted-foreground">
                Your recipe is saved in {householdName}. Publishing writes it to your own account, and that permission was added after you last signed in — reconnect to grant it,
                then publish again.
              </p>
              <Button size="sm" disabled={reauthPending} onClick={onReconnect}>
                {reauthPending ? <Spinner /> : null}
                Reconnect account
              </Button>
            </div>
          </div>
        )}

        {/* Error summary */}
        {issues.length > 0 && (
          <div className="flex items-start gap-3 rounded-lg border-2 border-destructive bg-[color-mix(in_oklab,var(--destructive)_8%,var(--card))] px-3.5 py-3 shadow-(--shadow-pop-sm)">
            <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-foreground">{issues.length === 1 ? "One thing needs a look" : `${issues.length} things need a look`}</div>
              <ul className="mt-1 mb-0 flex list-disc flex-col gap-0.5 pl-4 text-sm text-muted-foreground">
                {issues.map((iss, i) => (
                  <li key={i}>
                    {iss.path ? <span className="font-semibold text-foreground">{iss.path}: </span> : null}
                    {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Main column */}
          <div className="flex min-w-0 flex-col gap-5">
            <Card>
              <CardHeader>
                <CardTitle className="display-title">
                  <span className="flex items-center gap-2 text-lg">
                    <BookOpenText className="size-5" aria-hidden="true" />
                    The basics
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 items-start gap-6 sm:grid-cols-[1fr_240px]">
                  <div className="flex min-w-0 flex-col gap-5">
                    <div className="flex flex-col gap-2">
                      <label htmlFor="f-name" className="bt-label">
                        Name
                      </label>
                      <Input id="f-name" size="lg" value={name} onChange={(e) => set("name")(e.target.value)} placeholder="Brown butter chocolate chip cookies" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <label htmlFor="f-text" className="bt-label">
                        Description
                      </label>
                      <Textarea
                        id="f-text"
                        rows={4}
                        value={text}
                        onChange={(e) => set("text")(e.target.value)}
                        placeholder="A line or two about what this is and why you keep making it."
                      />
                      <p className="bt-field-description m-0">Shows under the title on the recipe page.</p>
                    </div>
                  </div>
                  <PhotoField photo={photo} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="display-title">
                  <span className="flex items-center gap-2 text-lg">
                    <ShoppingBasket className="size-5" aria-hidden="true" />
                    Ingredients
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <IngredientsEditor lines={ingredients} onChange={set("ingredients")} mode={ingMode} onModeChange={setIngMode} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="display-title">
                  <span className="flex items-center gap-2 text-lg">
                    <CookingPot className="size-5" aria-hidden="true" />
                    Instructions
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <InstructionsEditor lines={instructions} onChange={set("instructions")} mode={insMode} onModeChange={setInsMode} />
              </CardContent>
            </Card>

            <Accordion type="multiple">
              <AccordionItem value="times">
                <AccordionTrigger>
                  <Clock className="size-4" aria-hidden="true" />
                  Times &amp; yield
                  <span className="ml-2 text-sm font-normal text-muted-foreground">Optional</span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid max-w-[44rem] grid-cols-2 gap-4 sm:grid-cols-3">
                    <NumField label="Prep (min)" value={fields.prep} onChange={set("prep")} />
                    <NumField label="Cook (min)" value={fields.cook} onChange={set("cook")} />
                    <div className="flex flex-col gap-2">
                      <label className="bt-label">Yield</label>
                      <Input value={fields.recipeYield} onChange={(e) => set("recipeYield")(e.target.value)} placeholder="24 cookies" />
                    </div>
                  </div>
                  <p className="bt-field-description mt-3 mb-0">Stored as ISO-8601 durations in the record.</p>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="vocab">
                <AccordionTrigger>
                  <Compass className="size-4" aria-hidden="true" />
                  Cuisine, category, method &amp; diet
                  <span className="ml-2 text-sm font-normal text-muted-foreground">Optional · helps the randomizer later</span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid max-w-[52rem] grid-cols-2 gap-4 sm:grid-cols-4">
                    <VocabField label="Cuisine" dim="cuisine" value={fields.cuisine} onChange={set("cuisine")} />
                    <VocabField label="Category" dim="category" value={fields.category} onChange={set("category")} />
                    <VocabField label="Method" dim="cooking_method" value={fields.method} onChange={set("method")} />
                    <VocabField label="Suitable for diet" dim="diet" value={fields.diet} onChange={set("diet")} />
                  </div>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="keywords">
                <AccordionTrigger>
                  <Link2 className="size-4" aria-hidden="true" />
                  Keywords
                  <span className="ml-2 text-sm font-normal text-muted-foreground">Optional · {keywords.length} added</span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="flex flex-wrap items-center gap-2">
                    {keywords.map((k, i) => (
                      <Badge key={i} variant="secondary" size="sm">
                        {k}
                        <button
                          type="button"
                          onClick={() => set("keywords")(keywords.filter((_, j) => j !== i))}
                          aria-label={`Remove ${k}`}
                          className="ml-0.5 inline-flex items-center"
                        >
                          <X className="size-3" aria-hidden="true" />
                        </button>
                      </Badge>
                    ))}
                    <div className="grid w-64 min-w-0">
                      <Input
                        size="sm"
                        placeholder="Add a keyword and press enter"
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          const v = e.currentTarget.value.trim();
                          if (v && !keywords.includes(v)) set("keywords")([...keywords, v]);
                          e.currentTarget.value = "";
                        }}
                      />
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="nutrition">
                <AccordionTrigger>
                  <CookingPot className="size-4" aria-hidden="true" />
                  Nutrition
                  <span className="ml-2 text-sm font-normal text-muted-foreground">Optional · per serving</span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid max-w-[52rem] grid-cols-2 gap-4 sm:grid-cols-4">
                    <NumField label="Calories" value={fields.calories} onChange={set("calories")} placeholder="210" />
                    <NumField label="Protein (g)" value={fields.protein} onChange={set("protein")} placeholder="3" />
                    <NumField label="Fat (g)" value={fields.fat} onChange={set("fat")} placeholder="11" />
                    <NumField label="Carbs (g)" value={fields.carbs} onChange={set("carbs")} placeholder="26" />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>

          {/* Right rail */}
          <div className="flex flex-col gap-4 lg:sticky lg:top-4">
            <AttributionCard
              state={attribution}
              onChange={set("attribution")}
              locked={imported && sourceUrl ? { name: importHost ?? sourceUrl, url: sourceUrl } : null}
              onStartOver={edit ? undefined : () => setSourceUrl(null)}
            />

            <div className="flex flex-col gap-3 rounded-xl border-2 border-border bg-card p-3.5 shadow-(--shadow-pop-md)">
              <div className="flex items-center gap-2">
                <BookOpenText className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-bold">{edit ? "Who sees the change" : "Where it lands"}</span>
              </div>
              <p className="m-0 text-sm text-muted-foreground">
                {edit ? "Everyone in " : hasAccount ? "In " : "A draft in "}
                <strong className="text-foreground">{householdName}</strong>
                {edit
                  ? ". "
                  : hasAccount
                    ? ", where everyone in your household can read it, here or in another app they connect. "
                    : " — only in Buttery, where your household can read it. "}
                Nothing goes public until you publish it.
              </p>
              <Separator />
              <div className="flex flex-col gap-2">
                <Button variant="outline" onClick={() => setPreviewOpen(true)}>
                  <Eye data-icon="inline-start" aria-hidden="true" />
                  Preview
                </Button>
                {edit ? (
                  <Button pending={pending === "save"} disabled={saveDisabled} onClick={() => void submitEdit(edit)}>
                    {pending === "save" ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" aria-hidden="true" />}
                    Save changes
                  </Button>
                ) : (
                  <>
                    <Button
                      className="h-auto min-h-9 py-1.5 whitespace-normal touch:min-h-(--control-h-touch)"
                      pending={pending === "save"}
                      disabled={saveDisabled}
                      onClick={() => void submit(false)}
                    >
                      {pending === "save" ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" aria-hidden="true" />}
                      Save to {householdName}
                    </Button>
                    <Button variant="outline" disabled={saveDisabled} onClick={() => setConfirmPublish(true)}>
                      {pending === "publish" ? <Spinner data-icon="inline-start" /> : <BookOpenText data-icon="inline-start" aria-hidden="true" />}
                      Save &amp; publish publicly
                    </Button>
                  </>
                )}
                <Button variant="ghost" onClick={leaveTo}>
                  Cancel
                </Button>
              </div>
              {!attrDone && <p className="m-0 text-xs font-semibold text-destructive">Saving unlocks once the attribution is complete.</p>}
              {attrDone && photo.busy && <p className="m-0 text-xs font-semibold text-muted-foreground">Saving unlocks once the photo finishes uploading.</p>}
            </div>
          </div>
        </div>
      </div>

      <PreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} data={previewData} visibility={hasAccount ? "household" : "draft"} />
      <ConfirmDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title="Publish this recipe?"
        description="This makes the recipe public on the Atmosphere — a portable record in your account that other apps can read. It's hard to undo."
        confirmLabel="Publish"
        pending={pending === "publish"}
        onConfirm={() => {
          setConfirmPublish(false);
          void submit(true);
        }}
      />
      <DuplicateDialog open={duplicateId != null} onOpenChange={(o) => !o && setDuplicateId(null)} existingRecipeId={duplicateId} />
    </div>
  );
}

function NumField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <label className="bt-label">{label}</label>
      <Input type="number" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

function VocabField({ label, dim, value, onChange }: { label: string; dim: keyof typeof RECIPE_VOCAB; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <label className="bt-label">{label}</label>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {RECIPE_VOCAB[dim].map((o) => (
          <option key={o.slug} value={o.slug}>
            {o.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
