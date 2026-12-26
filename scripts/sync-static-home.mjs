import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDirectory = resolve(projectRoot, "public");

await mkdir(publicDirectory, { recursive: true });
await Promise.all(["index.html", "home.js", "home.css"].map((file) =>
  copyFile(resolve(projectRoot, file), resolve(publicDirectory, file)),
));
