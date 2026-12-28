import { copyFile } from "node:fs/promises";
import manifest from "../com.sturdza.totp.sdPlugin/manifest.json";
import { version } from "../package.json";

const folder = `${manifest.UUID}.sdPlugin`;
const bundledPackages = ["@elgato/streamdeck", "@elgato/utils", "@elgato/schemas", "@streamdeck/core", "ws", "zod"];

await checkVersions();
await bundle("src/plugin.ts", manifest.CodePath, { target: "node", format: "esm" });
await bundle("src/inspector/main.ts", "ui/inspector.js", { target: "browser", format: "iife" });
await copyFile("LICENSE", `${folder}/bin/LICENSE.txt`);
await Bun.write(`${folder}/bin/THIRD_PARTY.txt`, await readLicenses());

async function checkVersions() {
  if (manifest.Version !== `${version}.0`) throw new Error("Package and manifest versions differ.");
  if (!(await Bun.file("docs/badges.svg").text()).includes(`v${version}`))
    throw new Error("docs/badges.svg shows another version.");
}

async function bundle(entry: string, file: string, options: { target: "node" | "browser"; format: "esm" | "iife" }) {
  const { outputs } = await Bun.build({ entrypoints: [entry], minify: true, ...options });
  await Bun.write(`${folder}/${file}`, outputs[0]);
}

async function readLicenses() {
  const licenses = bundledPackages.map(async (name) => {
    const license = await Bun.file(`node_modules/${name}/LICENSE`).text();
    return `${name}\n${license}`;
  });
  return (await Promise.all(licenses)).join("\n");
}
