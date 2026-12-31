/** Run pnpm brand:build after changing the approved SVGs in docs/brand/buttery. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const root = join(import.meta.dirname, "..");
const web = join(root, "services/web/public");
const docs = join(root, "services/docs/static/img");
const source = (file: string) => readFileSync(join(root, "docs/brand/buttery", file), "utf8");
const icon = source("icon.svg");
const cream = "#FFF6E3";

function png(svg: string, size: number) {
  return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
}

// ICO directory entries point at the individual PNG frames, largest last.
function favicon(sizes: number[]) {
  const frames = sizes.map((size) => png(icon, size));
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  sizes.forEach((size, index) => {
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    const length = frames[index].length;
    directory.writeUInt32LE(length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += length;
  });
  return Buffer.concat([directory, ...frames]);
}

const ico = favicon([16, 24, 32, 48, 64]);
for (const folder of [web, docs]) writeFileSync(join(folder, "favicon.ico"), ico);
writeFileSync(join(web, "favicon.svg"), icon);
writeFileSync(join(web, "favicon.png"), png(icon, 32));

// Only favicons use Soft. Center the complete Sketch B on opaque cream.
// The nested SVG preserves the mark's aspect ratio in its square viewport.
function tile(size: number) {
  const inset = (320 - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">
  <rect width="320" height="320" fill="${cream}"/>
  ${source("mark.svg").replace("<svg ", `<svg x="${inset}" y="${inset}" width="${size}" height="${size}" `)}
</svg>\n`;
}
const home = tile(304);
// Keep the puddle and its offset shadow inside the central 80% diameter.
const maskable = tile(256);
writeFileSync(join(web, "icon-maskable.svg"), maskable);
for (const size of [192, 512]) {
  writeFileSync(join(web, `logo${size}.png`), png(home, size));
  writeFileSync(join(web, `icon-maskable-${size}.png`), png(maskable, size));
}
for (const size of [120, 152, 167, 180]) {
  const name = size === 180 ? "apple-touch-icon.png" : `apple-touch-icon-${size}x${size}.png`;
  writeFileSync(join(web, name), png(home, size));
}
writeFileSync(join(docs, "apple-touch-icon.png"), png(home, 180));
writeFileSync(join(docs, "logo.svg"), source("menu.svg"));
writeFileSync(join(docs, "logo-toasted.svg"), source("menu-toasted.svg"));

const hero = source("hero.svg").replace("<svg ", '<svg x="104" y="184" width="965" height="197" ');
const card = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Rubik" font-weight="700" fill="#2A1E12">
  <rect width="1200" height="630" fill="${cream}"/>
  <rect x="72" y="72" width="1056" height="486" rx="18"/>
  <rect x="60" y="60" width="1056" height="486" rx="18" fill="#FFFDF4" stroke="#2A1E12" stroke-width="10"/>
  <rect x="108" y="108" width="290" height="52" rx="26" fill="#FFD84D" stroke="#2A1E12" stroke-width="6"/>
  <text x="253" y="143" text-anchor="middle" font-size="26" letter-spacing="3">ALPHA PREVIEW</text>
  ${hero}
  <text x="112" y="460" font-size="40">A recipe management tool in the ATmosphere.</text>
</svg>\n`;
writeFileSync(join(web, "og-image.svg"), card);
const image = new Resvg(card, { font: { loadSystemFonts: false, fontFiles: [join(root, "services/web/src/server/og/fonts/Rubik-Bold.ttf")] } }).render().asPng();
for (const folder of [web, docs]) writeFileSync(join(folder, "og-image.png"), image);
