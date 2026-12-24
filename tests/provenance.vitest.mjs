import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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

describe("provenance shipped_files integrity", () => {
  it("matches every committed public/data file by exact bytes and SHA-256", () => {
    const entries = shippedEntries();
    expect(entries.length).toBeGreaterThan(0);
    for (const file of entries) {
      expect(file.path.startsWith("public/")).toBe(true);
      const abs = join(root, file.path);
      expect(existsSync(abs), `missing ${file.path}`).toBe(true);
      const buf = readFileSync(abs);
      expect(buf.length, `${file.path} bytes`).toBe(file.bytes);
      expect(createHash("sha256").update(buf).digest("hex"), `${file.path} sha256`).toBe(file.sha256);
    }
  });

  it("does not list the unshipped LOLA 16-bit PNG", () => {
    const paths = shippedEntries().map((file) => file.path);
    expect(paths).not.toContain("public/data/textures/ldem_4_u16.png");
    expect(existsSync(join(root, "public/data/textures/ldem_4_u16.png"))).toBe(false);
  });

  it("records credits.json and tour.json with live checksums", () => {
    const byPath = Object.fromEntries(shippedEntries().map((file) => [file.path, file]));
    for (const rel of ["public/data/credits.json", "public/data/tour.json", "public/data/missions.json"]) {
      const file = byPath[rel];
      expect(file, rel).toBeTruthy();
      const buf = readFileSync(join(root, rel));
      expect(buf.length).toBe(file.bytes);
      expect(createHash("sha256").update(buf).digest("hex")).toBe(file.sha256);
    }
  });

  it("keeps the Chang'e-4 GitHub source URL as a bare repository link", () => {
    const dataset = provenance.datasets.find((item) => item.id === "change4_lpr_radar");
    expect(dataset).toBeTruthy();
    const github = dataset.source_urls.find((url) => url.includes("github.com/Giacomo-Roncoroni/LPR_CE4"));
    expect(github).toBe("https://github.com/Giacomo-Roncoroni/LPR_CE4");
  });
});
