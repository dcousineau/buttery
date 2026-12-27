/* global process, Buffer */
// Old households of many shapes for `e2e-convert-deep.mjs`: rows as they stood before
// groups, put straight into Postgres. Every id and name carries this run's stamp, so
// two runs never meet. LOCAL STACK ONLY.
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { CHEF, db, one } from "./e2e-household-lib.mjs";

export const stamp = `${Date.now().toString(36)}${process.pid.toString(36)}`;
const ELSEWHERE = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const bucket = new S3Client({
  endpoint: process.env.BLOB_S3_ENDPOINT,
  region: process.env.BLOB_S3_REGION,
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.BLOB_S3_ACCESS_KEY_ID, secretAccessKey: process.env.BLOB_S3_SECRET_ACCESS_KEY },
});

const seeded = { households: [], recipes: [] };
export const recipeId = (key) => `e2e-deep-${key}-${stamp}`;
export const householdId = (key) => `01E2EDEEP${key}${stamp}`;

/** Insert one row, given as an object. */
async function insert(table, row) {
  const columns = Object.keys(row);
  await db.query(`insert into ${table} (${columns.map((column) => `"${column}"`).join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
}

async function photo(id, bytes) {
  const key = `uploads/${id}.png`;
  if (bytes) await bucket.send(new PutObjectCommand({ Bucket: process.env.BLOB_S3_BUCKET, Key: key, Body: bytes, ContentType: "image/png" }));
  await insert("recipe_pending_image", { recipe_id: id, object_key: key, mime: "image/png", alt: `Photo of ${id}` });
}

/**
 * The kinds of recipe an old box can hold. Each returns what its record must say, as
 * a check on the record.
 */
const KINDS = {
  /** Somebody else's public recipe, kept as a link. */
  public: async (id) => {
    const uri = `at://${ELSEWHERE}/exchange.recipe.recipe/${id}`;
    await insert("recipe", { id, origin: "sync", visibility: "public", name: id, did: ELSEWHERE, rkey: id, uri, cid: CID });
    return (r) => r.source?.uri === uri && r.source.cid === CID && !r.recipe;
  },
  /** One the owner published from Buttery. */
  published: async (id) => {
    const uri = `at://${CHEF.did}/exchange.recipe.recipe/${id}`;
    await insert("recipe", { id, origin: "local", visibility: "public", name: id, did: CHEF.did, rkey: id, uri, cid: CID });
    return (r) => r.source?.uri === uri && !r.recipe;
  },
  draft: async (id) => {
    await insert("recipe", { id, origin: "local", visibility: "draft", name: id });
    await insert("recipe_ingredient", { recipe_id: id, ordinal: 0, text: "water" });
    await insert("recipe_instruction", { recipe_id: id, ordinal: 0, text: "Heat." });
    return (r) => !r.source && r.recipe?.name === id && r.recipe.ingredients.length === 1 && !r.recipe.embed;
  },
  /** Every field a draft can have. */
  full: async (id) => {
    await insert("recipe", {
      id,
      origin: "local",
      visibility: "draft",
      name: id,
      description: "Crème brûlée, 味噌, 🍲",
      recipe_yield: "4 servings",
      prep_time: "PT10M",
      prep_time_seconds: 600,
      cook_time: "PT1H",
      cook_time_seconds: 3600,
      total_time: "PT1H10M",
      total_time_seconds: 4200,
      recipe_cuisine: "italian",
      suitable_for_diet: ["vegan"],
      calories: 320,
      fat_content: "12.5",
      protein_content: "9",
      carbohydrate_content: "40.25",
    });
    for (const [ordinal, text] of ["2 cups flour", "½ tsp salt", "1 œuf"].entries()) await insert("recipe_ingredient", { recipe_id: id, ordinal, text });
    for (const [ordinal, text] of ["Mix.", "Bake at 180 °C."].entries()) await insert("recipe_instruction", { recipe_id: id, ordinal, text });
    for (const keyword of ["cozy", "été"]) await insert("recipe_keyword", { recipe_id: id, keyword });
    const raw = { $type: "exchange.recipe.defs#attributionPerson", name: "Gran" };
    await insert("recipe_attribution", { recipe_id: id, kind: "person", display_name: "Gran", raw: JSON.stringify(raw) });
    await photo(id, PNG);
    return ({ source, recipe }) =>
      !source &&
      recipe?.text === "Crème brûlée, 味噌, 🍲" &&
      recipe.ingredients.join("|") === "2 cups flour|½ tsp salt|1 œuf" &&
      recipe.instructions.length === 2 &&
      recipe.keywords.toSorted().join() === ["cozy", "été"].toSorted().join() &&
      recipe.recipeYield === "4 servings" &&
      recipe.totalTime === "PT1H10M" &&
      recipe.nutrition.calories === 320 &&
      recipe.nutrition.fatContent === "12.5" &&
      recipe.recipeCuisine === "exchange.recipe.defs#cuisineItalian" &&
      recipe.attribution.name === "Gran" &&
      recipe.embed?.images?.[0]?.image?.mimeType === "image/png" &&
      recipe.embed.images[0].alt === `Photo of ${id}`;
  },
  /** A name and nothing else. */
  bare: async (id) => {
    await insert("recipe", { id, origin: "local", visibility: "draft", name: id });
    return (r) => r.recipe?.name === id && r.recipe.ingredients.length === 0;
  },
  /** A photo over the record's limit stays out of the record, and the recipe goes in. */
  bigPhoto: async (id) => {
    const holds = await KINDS.draft(id);
    await photo(id, Buffer.concat([PNG, Buffer.alloc(1_100_000)]));
    return holds;
  },
  /** A photo that is no longer in the bucket. */
  lostPhoto: async (id) => {
    const holds = await KINDS.draft(id);
    await photo(id, null);
    return holds;
  },
};

/**
 * Seed one old household.
 *
 * `members`: `[person, role, extra columns]`. `recipes`: `[key, kind, box row columns,
 * note]`. `collections`: `[key, name, recipe keys, columns]`, in order.
 */
export async function seedOld(key, name, { members = [[CHEF, "owner"]], recipes = [], collections = [] } = {}) {
  const id = householdId(key);
  seeded.households.push(id);
  await insert("household", { id, name, created_by_did: CHEF.did });
  for (const [i, [person, role, extra]] of members.entries()) {
    await insert("household_member", { household_id: id, did: person.did, role, joined_at: new Date(Date.UTC(2026, 0, i + 1)), ...extra });
  }
  const holds = new Map();
  for (const [recipeKey, kind, row = {}, note] of recipes) {
    const recipe = recipeId(recipeKey);
    // The same recipe can be in two boxes.
    if (!seeded.recipes.some((known) => known.id === recipe)) seeded.recipes.push({ id: recipe, holds: await KINDS[kind](recipe) });
    const inRecord = seeded.recipes.find((known) => known.id === recipe).holds;
    const favorite = row.favorite ?? false;
    await insert("household_recipe", { household_id: id, recipe_id: recipe, added_by_did: CHEF.did, ...row });
    if (note) await insert("household_recipe_note", { household_id: id, recipe_id: recipe, author_did: CHEF.did, body: note });
    holds.set(recipe, (r) => inRecord(r) && r.favorite === favorite && (r.note ?? null) === (note ?? null) && r.addedBy === (row.added_by_did ?? CHEF.did));
  }
  for (const [position, [collectionKey, collectionName, keys, row]] of collections.entries()) {
    const collection = householdId(`c${collectionKey}`);
    await insert("recipe_collection", { id: collection, household_id: id, name: collectionName, position, created_by_did: CHEF.did, ...row });
    for (const [place, recipeKey] of keys.entries()) {
      await insert("recipe_collection_entry", { collection_id: collection, household_id: id, recipe_id: recipeId(recipeKey), position: place, added_by_did: CHEF.did });
    }
  }
  return { id, name, holds, members: members.map(([person, role]) => [person.did, role]) };
}

/** What else an old household keeps, which converting has no business with. */
export async function seedPlans(old, recipeKey) {
  const base = { household_id: old.id, created_by_did: CHEF.did };
  await insert("meal_plan_entry", { ...base, id: `${old.id}m1`, plan_date: "2026-12-28", slot: "dinner", kind: "recipe", position: 0, recipe_id: recipeId(recipeKey) });
  await insert("meal_plan_entry", { ...base, id: `${old.id}m2`, plan_date: "2026-12-29", slot: "lunch", kind: "note", position: 0, body: "Leftovers" });
  await insert("household_preference", { household_id: old.id, timezone: "Europe/Lisbon", week_start_day: 1 });
  await insert("household_recipe_meta", { household_id: old.id, recipe_id: recipeId(recipeKey), ns: "e2e", key: "scale", value: JSON.stringify({ by: 2 }) });
  await insert("grocery_item", { ...base, id: `${old.id}g1`, name_norm: "oat milk", display_name: "Oat milk", aisle: "dairy_eggs", is_manual: true });
}

/** All that converting may set, by table. */
const GROUP_COLUMNS = {
  household: ["group_handle"],
  household_recipe: ["rkey", "record_cid", "publish_state", "space_revision", "space_image"],
  recipe_collection: ["publish_state", "space_revision", "space_cid"],
};
const BOXED = "(select recipe_id from household_recipe where household_id = $1)";
const TABLES = {
  household: "id = $1",
  household_member: "household_id = $1",
  household_invite: "household_id = $1",
  household_preference: "household_id = $1",
  household_recipe: "household_id = $1",
  household_recipe_note: "household_id = $1",
  household_recipe_meta: "household_id = $1",
  recipe_collection: "household_id = $1",
  recipe_collection_entry: "household_id = $1",
  meal_plan_entry: "household_id = $1",
  grocery_item: "household_id = $1",
  recipe: `id in ${BOXED}`,
  ...Object.fromEntries(["ingredient", "instruction", "keyword", "attribution", "image", "pending_image", "meta"].map((part) => [`recipe_${part}`, `recipe_id in ${BOXED}`])),
};

/**
 * Every row this household has, one by one, as `<table> <hash>`, sorted. The columns
 * that converting may set are left out, unless `everything`.
 */
export async function snapshot(id, { everything = false } = {}) {
  const rows = [];
  for (const [table, where] of Object.entries(TABLES)) {
    const ignored = everything ? [] : (GROUP_COLUMNS[table] ?? []);
    const found = await db.query(`select md5((to_jsonb(t) - $2::text[])::text) as hash from ${table} t where ${where}`, [id, ignored]);
    rows.push(...found.rows.map((row) => `${table} ${row.hash}`));
  }
  return rows.toSorted();
}

/** Delete all that was seeded, and Buttery's sign-in to the groups made for it. */
export async function unseedAll() {
  const ids = seeded.households;
  await db.query("delete from atproto_oauth_session where key in (select group_did from household_group where household_id = any($1))", [ids]);
  await db.query("update session set active_household_id = null where active_household_id = any($1)", [ids]);
  await db.query("delete from household where id = any($1)", [ids]);
  await db.query("delete from recipe where id = any($1)", [seeded.recipes.map((recipe) => recipe.id)]);
  const left = await one("select (select count(*) from household where id like $1)::int + (select count(*) from recipe where id like $1)::int as n", [`%${stamp}%`]);
  return left.n;
}
/** Have `unseedAll` take these too: rows the app made during the run. */
export const alsoUnseed = ({ households = [], recipes = [] }) => {
  seeded.households.push(...households);
  seeded.recipes.push(...recipes.map((id) => ({ id })));
};
