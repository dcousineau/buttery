import { mintTid } from "@buttery/pipeline-contract/tid";
import { isTidString } from "@atproto/lex";
import { describe, expect, it } from "vitest";
import { type SavedRecipeFacts, buildSavedRecipe } from "./saved-recipe";

const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";
const BLOB = { $type: "blob" as const, ref: { $link: "bafkreibme22gw2h7y2h7tg2fhqotaqjucnbc24deqo72b6mkl2egezxhvy" }, mimeType: "image/png", size: 69 };
const NOW = new Date("2026-12-25T10:00:00.000Z");

const facts = (over: Partial<SavedRecipeFacts> = {}): SavedRecipeFacts => ({
  source: null,
  recipe: {
    name: "Toast",
    text: "",
    ingredients: ["bread"],
    instructions: ["Toast it."],
    keywords: undefined,
    attribution: { $type: "exchange.recipe.defs#attributionPerson", name: "Gran" },
  },
  image: null,
  overrides: null,
  note: null,
  favorite: false,
  addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
  addedAt: new Date("2026-12-01T00:00:00.000Z"),
  ...over,
});

function build(over?: Partial<SavedRecipeFacts>) {
  const built = buildSavedRecipe(facts(over), NOW);
  if (built.status !== "ok") throw new Error(JSON.stringify(built.issues));
  return built.record;
}

describe("buildSavedRecipe", () => {
  it("holds a household recipe whole, and leaves out what it does not have", () => {
    expect(build()).toEqual({
      $type: "recipes.buttery.savedRecipe",
      recipe: { name: "Toast", ingredients: ["bread"], instructions: ["Toast it."], attribution: { $type: "exchange.recipe.defs#attributionPerson", name: "Gran" } },
      favorite: false,
      addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-25T10:00:00.000Z",
    });
  });

  it("only points at a public recipe, with the household's note and favourite beside it", () => {
    const source = { uri: "at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/exchange.recipe.recipe/01KTOAST", cid: CID };
    expect(build({ source, note: "Less salt", favorite: true, image: { blob: BLOB, alt: "x" } })).toEqual({
      $type: "recipes.buttery.savedRecipe",
      source,
      note: "Less salt",
      favorite: true,
      addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-25T10:00:00.000Z",
    });
  });

  it("carries only the changed fields of a public recipe the household edited", () => {
    const source = { uri: "at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/exchange.recipe.recipe/01KTOAST", cid: CID };
    expect(build({ source, overrides: { name: "Our toast" } })).toMatchObject({ source, recipe: { name: "Our toast" } });
  });

  it("refers to the household's own photo by blob", () => {
    expect(build({ image: { blob: BLOB, alt: "Toast" } })).toMatchObject({
      recipe: { embed: { $type: "exchange.recipe.recipe#imagesEmbed", images: [{ alt: "Toast", image: BLOB }] } },
    });
  });

  it("refuses what the lexicon refuses", () => {
    const built = buildSavedRecipe(facts({ source: { uri: "at://did:plc:x/y/z", cid: "not a cid" } }), NOW);
    expect(built.status).toBe("invalid");
  });
});

describe("mintTid", () => {
  it("mints valid keys that sort in the order they were made", () => {
    const tids = Array.from({ length: 2_000 }, mintTid);
    expect(tids.every(isTidString)).toBe(true);
    expect(tids).toEqual([...new Set(tids)].sort());
  });
});
