// Every icon of the site from the app's own icon (apps/desktop/public/app-icon.svg): `pnpm icons`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const source = readFileSync("../desktop/public/app-icon.svg", "utf8");
// The app icon has a 100 px margin around its 824 px tile: the site's icons are the tile itself
const inner = source.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<rect[^>]*\/>/, "");
const tile = (rx: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 100 824 824"><rect x="100" y="100" width="824" height="824" rx="${rx}" fill="#F26A2E"/>${inner}</svg>`;
/** Android crops maskable icons to a circle: the mark goes inside the middle 80 % */
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 100 824 824"><rect x="100" y="100" width="824" height="824" fill="#F26A2E"/><g transform="translate(512 512) scale(0.8) translate(-512 -512)">${inner}</g></svg>`;
const png = (svg: string, size: number) => sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

mkdirSync("public/icons", { recursive: true });
writeFileSync("src/app/icon.svg", tile(186));
writeFileSync("src/app/apple-icon.png", await png(tile(0), 180)); // iOS rounds it and does not allow transparency
for (const size of [192, 512]) {
  writeFileSync(`public/icons/icon-${size}.png`, await png(tile(186), size));
  writeFileSync(`public/icons/maskable-${size}.png`, await png(maskable, size));
}

// favicon.ico: 16, 32 and 48 px PNGs inside the ICO container
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((s) => png(tile(186), s)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
images.forEach((image, i) => {
  const entry = 6 + 16 * i;
  head[entry] = head[entry + 1] = sizes[i]!;
  head.writeUInt16LE(1, entry + 4);
  head.writeUInt16LE(32, entry + 6);
  head.writeUInt32LE(image.length, entry + 8);
  head.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([head, ...images]));
