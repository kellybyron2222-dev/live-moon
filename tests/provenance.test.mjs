import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const provenance = JSON.parse(readFileSync(join(root, "public/data/provenance.json"), "utf8"));

function shippedEntries() {
  const entries = [];
  for (const dataset of provenance.datasets) {
    for (const file of dataset.shipped_files ?? []) entries.push(file);
  }
  for (const file of provenance.other_shipped_files?.files ?? []) entries.push(file);
  return entries;
}

test("every provenance shipped_files path exists and matches bytes plus SHA-256", () => {
  const entries = shippedEntries();
  assert.ok(entries.length > 0);
  for (const file of entries) {
    assert.equal(file.path.startsWith("public/"), true, file.path);
    const abs = join(root, file.path);
    assert.equal(existsSync(abs), true, `missing ${file.path}`);
    const buf = readFileSync(abs);
    assert.equal(buf.length, file.bytes, `${file.path} bytes`);
    assert.equal(createHash("sha256").update(buf).digest("hex"), file.sha256, `${file.path} sha256`);
  }
});

test("provenance does not list the unshipped LOLA 16-bit PNG", () => {
  const paths = shippedEntries().map((file) => file.path);
  assert.equal(paths.includes("public/data/textures/ldem_4_u16.png"), false);
  assert.equal(existsSync(join(root, "public/data/textures/ldem_4_u16.png")), false);
});

test("Chang'e-4 GitHub source URL is a bare repository link", () => {
  const dataset = provenance.datasets.find((item) => item.id === "change4_lpr_radar");
  assert.ok(dataset);
  const github = dataset.source_urls.find((url) => url.includes("github.com/Giacomo-Roncoroni/LPR_CE4"));
  assert.equal(github, "https://github.com/Giacomo-Roncoroni/LPR_CE4");
});
