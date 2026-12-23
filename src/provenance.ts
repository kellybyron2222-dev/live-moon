import { dataUrl } from "./data";
import type { ProvenanceDataset, ProvenanceFile } from "./types";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function statusLabel(status: string): string {
  const key = status.trim().toLowerCase();
  if (key === "live") return "Live";
  if (key === "near-live" || key === "near_live") return "Near-live";
  if (key === "historic") return "Historic";
  if (key === "static") return "Static";
  return status;
}

function statusClass(status: string): string {
  const key = status.trim().toLowerCase();
  if (key === "live") return "live";
  if (key === "near-live" || key === "near_live") return "near";
  if (key === "static") return "static";
  return "hist";
}

function formatUnknown(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function listHtml(items: unknown[] | undefined): string {
  if (!items?.length) return `<p class="hint">None recorded.</p>`;
  return `<ul>${items.map((item) => `<li>${escapeHtml(formatUnknown(item))}</li>`).join("")}</ul>`;
}

function conventionHtml(value: unknown): string {
  if (value == null) return `<p class="hint">Not recorded.</p>`;
  if (typeof value === "string") return `<p>${escapeHtml(value)}</p>`;
  if (typeof value === "object") {
    const rows = Object.entries(value as Record<string, unknown>)
      .map(([key, val]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(formatUnknown(val))}</dd>`)
      .join("");
    return `<dl class="kv">${rows}</dl>`;
  }
  return `<p>${escapeHtml(formatUnknown(value))}</p>`;
}

function checksumTables(dataset: ProvenanceDataset): string {
  const rawRows = dataset.raw_files
    .map(
      (file) =>
        `<tr><td>${escapeHtml(file.filename)}</td><td>${file.bytes.toLocaleString()}</td><td><code>${escapeHtml(file.md5)}</code></td></tr>`,
    )
    .join("");
  const shippedRows = dataset.shipped_files
    .map(
      (file) =>
        `<tr><td>${escapeHtml(file.path)}</td><td>${file.bytes.toLocaleString()}</td><td><code>${escapeHtml(file.sha256)}</code></td></tr>`,
    )
    .join("");
  return `
    <details class="checksums">
      <summary>Raw MD5 (${dataset.raw_files.length}) and shipped SHA-256 (${dataset.shipped_files.length})</summary>
      ${dataset.raw_note ? `<p class="hint">${escapeHtml(dataset.raw_note)}</p>` : ""}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Raw file</th><th>Bytes</th><th>MD5</th></tr></thead>
          <tbody>${rawRows || `<tr><td colspan="3">No raw files listed.</td></tr>`}</tbody>
        </table>
      </div>
      ${dataset.shipped_note ? `<p class="hint">${escapeHtml(dataset.shipped_note)}</p>` : ""}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Shipped file</th><th>Bytes</th><th>SHA-256</th></tr></thead>
          <tbody>${shippedRows || `<tr><td colspan="3">No shipped files listed.</td></tr>`}</tbody>
        </table>
      </div>
    </details>
  `;
}

function datasetCard(dataset: ProvenanceDataset): string {
  const urls = (dataset.source_urls ?? [])
    .map((url) => `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a>`)
    .join("<br />");
  const retrieved = dataset.retrieved_utc
    ? escapeHtml(dataset.retrieved_utc)
    : "Not a downloaded snapshot";
  const haystack = [
    dataset.id,
    dataset.name,
    dataset.status,
    dataset.agency_and_citation,
    ...(dataset.source_urls ?? []),
    ...(dataset.caveats ?? []).map(formatUnknown),
    ...(dataset.verification_checks ?? []).map(formatUnknown),
    ...dataset.raw_files.map((f) => `${f.filename} ${f.md5}`),
    ...dataset.shipped_files.map((f) => `${f.path} ${f.sha256}`),
  ]
    .join(" ")
    .toLowerCase();
  return `
    <article class="audit-card" data-audit-text="${escapeHtml(haystack)}">
      <header>
        <span class="badge ${statusClass(dataset.status)}">${escapeHtml(statusLabel(dataset.status))}</span>
        <h3>${escapeHtml(dataset.name)}</h3>
        <p class="hint">${escapeHtml(dataset.id)}</p>
      </header>
      <p>${escapeHtml(dataset.agency_and_citation)}</p>
      <p><strong>Retrieved UTC:</strong> ${retrieved}${dataset.retrieved_note ? ` · ${escapeHtml(dataset.retrieved_note)}` : ""}</p>
      <p><strong>Sources:</strong><br />${urls || "None listed."}</p>
      <details>
        <summary>Processing steps and coordinate convention</summary>
        ${listHtml(dataset.processing_steps)}
        <h4>Coordinate convention</h4>
        ${conventionHtml(dataset.coordinate_convention)}
        ${dataset.pipeline_scripts?.length ? `<h4>Pipeline scripts</h4>${listHtml(dataset.pipeline_scripts)}` : ""}
      </details>
      <details open>
        <summary>Verification spot-checks</summary>
        ${listHtml(dataset.verification_checks)}
      </details>
      <details>
        <summary>Honest caveats</summary>
        ${listHtml(dataset.caveats)}
      </details>
      ${checksumTables(dataset)}
    </article>
  `;
}

export function renderProvenanceDrawer(file: ProvenanceFile | null): string {
  if (!file) {
    return `<p>provenance.json could not be loaded.</p>`;
  }
  const rawCount = file.datasets.reduce((n, ds) => n + ds.raw_files.length, 0);
  const shippedCount =
    file.datasets.reduce((n, ds) => n + ds.shipped_files.length, 0) + (file.other_shipped_files?.files.length ?? 0);
  const checksumCount = rawCount + shippedCount;
  const legend = file.status_legend
    ? Object.entries(file.status_legend)
        .map(([key, text]) => `<li><strong>${escapeHtml(statusLabel(key))}.</strong> ${escapeHtml(text)}</li>`)
        .join("")
    : "";
  const other = file.other_shipped_files?.files?.length
    ? `<details class="checksums"><summary>Other shipped files (${file.other_shipped_files.files.length})</summary>
        <p class="hint">${escapeHtml(file.other_shipped_files.note ?? "")}</p>
        <div class="table-wrap"><table><thead><tr><th>Shipped file</th><th>Bytes</th><th>SHA-256</th></tr></thead><tbody>
        ${file.other_shipped_files.files
          .map(
            (f) =>
              `<tr><td>${escapeHtml(f.path)}</td><td>${f.bytes.toLocaleString()}</td><td><code>${escapeHtml(f.sha256)}</code></td></tr>`,
          )
          .join("")}
        </tbody></table></div></details>`
    : "";
  const missing = file.not_included?.length
    ? `<h3>Not included</h3><ul>${file.not_included
        .map((item) => `<li><strong>${escapeHtml(item.name)}.</strong> ${escapeHtml(item.reason)}</li>`)
        .join("")}</ul>`
    : "";
  return `
    <div class="audit-toolbar">
      <label class="field">Search datasets, checks, or checksums
        <input type="search" id="audit-search" placeholder="Chang'e-4, Horizons, MD5, SHA-256…" />
      </label>
      <a class="download-link" href="${escapeHtml(dataUrl("provenance.json"))}" download="provenance.json">Download provenance.json</a>
    </div>
    <p class="hint">${escapeHtml(file.purpose ?? "")}</p>
    <p>${escapeHtml(file.honesty ?? "")}</p>
    <p class="readout">Generated ${escapeHtml(file.generated_utc)} · ${file.datasets.length} dataset families · ${checksumCount} checksums (${rawCount} raw MD5, ${shippedCount} shipped SHA-256)</p>
    ${legend ? `<ul class="audit-legend">${legend}</ul>` : ""}
    <div id="audit-cards">${file.datasets.map(datasetCard).join("")}</div>
    ${other}
    ${missing}
  `;
}

export function filterProvenanceCards(query: string): void {
  const q = query.trim().toLowerCase();
  for (const card of document.querySelectorAll<HTMLElement>("#audit-cards .audit-card")) {
    const hay = card.dataset.auditText ?? "";
    card.hidden = Boolean(q) && !hay.includes(q);
  }
}
