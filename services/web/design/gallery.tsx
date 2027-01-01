import { MisePhase } from "#/components/recipes/cook/MisePhase";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import "../src/styles.css";
import { Button } from "#/components/ui/button";
import { Badge } from "#/components/ui/badge";
import { Input } from "#/components/ui/input";
import { CheckboxRow } from "#/components/ui/checkbox";
import { Dialog, DialogClose, DialogDescription, DialogTitle, DialogTrigger, ResponsiveDialog, DialogContent } from "#/components/ui/dialog";
import { PaneTitleBar, Page, PageHeader, Container, Section, Stack, Cluster, AutoGrid, SplitView, ActionBar } from "#/components/ui/layout";
import { FilterBar, FilterChip, SearchField, SegmentedControl, Stepper, ButtonGroup } from "#/components/ui/controls";
import {
  Panel,
  Surface,
  SectionDivider,
  InteractiveCard,
  ListGroup,
  ListItem,
  MetadataList,
  Breadcrumb,
  BackLink,
  Tabs,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBanner,
} from "#/components/ui/patterns";

function Gallery() {
  const [factor, setFactor] = useState(1);
  const [metric, setMetric] = useState(false);
  const [prepped, setPrepped] = useState<number[]>([]);
  const [cooking, setCooking] = useState(false);
  const [query, setQuery] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [view, setView] = useState("week");
  const [servings, setServings] = useState(4);
  const [dark, setDark] = useState(false);
  const [selected, setSelected] = useState(true);
  return (
    <>
      <div className="gingham-band" />
      <Page>
        <Container>
          <Stack className="gap-(--space-section)">
            <PageHeader
              eyebrow={
                <Badge variant="secondary" className="mb-3">
                  Buttery
                </Badge>
              }
              title="Design system"
              description="Kitchen tools, from the smallest label to the whole recipe box."
              actions={
                <Button
                  variant="outline"
                  aria-pressed={dark}
                  onClick={() => {
                    document.documentElement.classList.toggle("dark", !dark);
                    setDark(!dark);
                  }}
                >
                  Dark theme
                </Button>
              }
            />
            <Section title="Surfaces and type">
              <AutoGrid>
                {[
                  ["Butter", "bg-secondary text-secondary-foreground"],
                  ["Primary", "bg-primary text-primary-foreground"],
                  ["Paper", "bg-card text-card-foreground"],
                ].map(([label, style]) => (
                  <Surface key={label} tone="card" className={style + " p-4"}>
                    <p className="text-pane-title m-0">{label}</p>
                    <p className="text-dense mb-0">Alfa Slab One · Rubik</p>
                  </Surface>
                ))}
              </AutoGrid>
              <Cluster>
                {["shadow-pop-sm", "shadow-pop", "shadow-pop-md", "shadow-pop-lg"].map((style) => (
                  <Surface tone="card" className={style + " px-3 py-2 text-caption"} key={style}>
                    {style}
                  </Surface>
                ))}
              </Cluster>
            </Section>
            <Section title="Controls">
              <Cluster>
                {(["default", "secondary", "outline", "ghost", "link", "destructive"] as const).map((variant) => (
                  <Button variant={variant} key={variant}>
                    {variant}
                  </Button>
                ))}
                <Button disabled>Disabled</Button>
              </Cluster>
              <Cluster>
                {(["xs", "sm", "default", "lg", "xl", "2xl"] as const).map((size) => (
                  <Button key={size} size={size} variant="outline">
                    {size}
                  </Button>
                ))}
              </Cluster>
              <AutoGrid>
                {(["Default", "Warning", "Invalid", "Disabled"] as const).map((state) => (
                  <label key={state} className="text-ui">
                    {state}
                    <Input className="mt-1" placeholder="Recipe name" aria-invalid={state === "Invalid"} data-warning={state === "Warning"} disabled={state === "Disabled"} />
                  </label>
                ))}
              </AutoGrid>
            </Section>
            <Section title="Planning dinner">
              <Panel>
                <PaneTitleBar title="Meal plan">
                  <SegmentedControl
                    label="Layout"
                    value={view}
                    onValueChange={setView}
                    options={[
                      { value: "week", label: "Week" },
                      { value: "days", label: "Days" },
                    ]}
                  />
                </PaneTitleBar>
              </Panel>
              <AutoGrid>
                <SearchField value={query} onValueChange={setQuery} label="Search recipes" />
                <FilterBar label="Filters">
                  <FilterChip selected={favorite} onChange={setFavorite}>
                    Favorites
                  </FilterChip>
                </FilterBar>
                <Stepper label="servings" value={servings} onValueChange={setServings} min={1} max={12} />
              </AutoGrid>
              <ListGroup>
                <ListItem
                  title="Lemon pasta"
                  description="Dinner · 20 min"
                  trailing={<Badge size="xs">Vegetarian</Badge>}
                  actions={
                    <Dialog>
                      <DialogTrigger render={<Button variant="outline" />}>Edit dinner</DialogTrigger>
                      <ResponsiveDialog size="xl">
                        <DialogTitle>Edit dinner</DialogTitle>
                        <DialogDescription>Change the number of servings.</DialogDescription>
                        <Stepper label="dinner servings" value={servings} onValueChange={setServings} min={1} />
                        <ActionBar>
                          <DialogClose render={<Button />}>Done</DialogClose>
                        </ActionBar>
                      </ResponsiveDialog>
                    </Dialog>
                  }
                />
              </ListGroup>
              <Tabs
                label="Recipe"
                items={[
                  { label: "Ingredients", value: "ingredients", content: <CheckboxRow>Lemons</CheckboxRow> },
                  { label: "Method", value: "method", content: "Zest the lemons." },
                ]}
              />
              <Breadcrumb
                items={[
                  { label: "Kitchen", href: "#gallery" },
                  { label: "Dinner", href: "#dinner" },
                ]}
              />
              <BackLink href="#gallery">Back to the top</BackLink>
            </Section>
            <Section title="Feedback">
              <StatusBanner>Your shopping list is available offline.</StatusBanner>
              <AutoGrid>
                <EmptyState title="Your shelf is empty" description="Add a recipe to get started." />
                <LoadingState>Fetching recipes…</LoadingState>
                <ErrorState>Recipes couldn’t load.</ErrorState>
              </AutoGrid>
            </Section>
            <SectionDivider />
            <Section title="Cook mode">
              <Dialog
                onOpenChange={(open) => {
                  if (open) setCooking(false);
                }}
              >
                <DialogTrigger render={<InteractiveCard />}>
                  <span className="text-item-title">Start cooking</span>
                </DialogTrigger>
                <DialogContent size="fullscreen" className="gap-2 p-3">
                  <DialogTitle>Lemon pasta</DialogTitle>
                  {!cooking ? (
                    <MisePhase
                      title="Prep"
                      ingredients={["Lemons", "Pasta"]}
                      serves={4 * factor}
                      factor={factor}
                      metric={metric}
                      prepped={prepped}
                      onTogglePrep={(i) => setPrepped((prev) => (prev.includes(i) ? prev.filter((n) => n !== i) : [...prev, i]))}
                      onFactor={setFactor}
                      onMetric={setMetric}
                      onStart={() => setCooking(true)}
                    />
                  ) : (
                    <>
                      <DialogDescription className="text-cook-body">Zest the lemons into a bowl.</DialogDescription>
                      <CheckboxRow size="xl">Lemons</CheckboxRow>
                    </>
                  )}
                  <ButtonGroup label="Cooking">
                    <DialogClose render={<Button size="2xl" />}>Finish</DialogClose>
                  </ButtonGroup>
                </DialogContent>
              </Dialog>
            </Section>
          </Stack>
        </Container>
      </Page>
      <div data-testid="split">
        <SplitView
          selected={selected}
          rail={<aside className="hidden w-[232px] flex-none bg-muted p-4 @min-[60rem]/split:block">Collections</aside>}
          list={
            <Panel className="p-4">
              <Button onClick={() => setSelected(true)}>Lemon pasta</Button>
            </Panel>
          }
          detail={
            <Stack className="p-4">
              <Button variant="outline" className="self-start @min-[45rem]/split:hidden" onClick={() => setSelected(false)}>
                All recipes
              </Button>
              <h2 className="text-pane-title m-0">Lemon pasta</h2>
              <MetadataList
                items={[
                  { label: "Servings", value: servings },
                  { label: "Prep", value: "10 min" },
                ]}
              />
            </Stack>
          }
        />
      </div>
    </>
  );
}
createRoot(document.getElementById("gallery")!).render(<Gallery />);
