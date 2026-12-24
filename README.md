# VaultLift

**100% client-side Notion Export (`.zip`) → Clean Obsidian Vault (with native `.base` Databases), Git Markdown, or AI/LLM Knowledge Folder.**

[![Live App](https://img.shields.io/badge/Live%20App-vaultlift--gamma.vercel.app-d44f27?style=for-the-badge)](https://vaultlift-gamma.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-1d7a54?style=for-the-badge)](./LICENSE)
[![Zero Uploads](https://img.shields.io/badge/Privacy-100%25%20Client--Side-111a17?style=for-the-badge)](https://vaultlift-gamma.vercel.app)

> **Your notes never leave your browser.** Every step — nested ZIP unpacking, CSV schema inference, YAML frontmatter injection, Obsidian `.base` generation, link repair, synced-block deduplication, asset consolidation, and ZIP repackaging — runs locally inside a Web Worker.

[**Try VaultLift Live →**](https://vaultlift-gamma.vercel.app) *(includes a one-click sample Notion export)*

![VaultLift Landing Studio](docs/screenshots/landing.png)

---

## Why VaultLift?

Obsidian's `.zip` importer warns that it **does not preserve Notion databases**, and Notion's own Markdown & CSV export leaves behind 32-character UUID hashes, broken links, scattered `Untitled.png` collisions, raw HTML callouts, and disconnected `.csv` spreadsheets.

VaultLift fixes the entire export in one local pass and lets you inspect every diff, Kanban board, `.base` YAML file, and broken link **before** you download.

![VaultLift Database Resurrection Inspector](docs/screenshots/databases.png)

---

## Key Features

### 1. Database Resurrection (Native Obsidian `.base` Support)
- Automatically prefers Notion's `_all.csv` over partial duplicate `.csv` exports.
- Infers rich column schemas: **dates** (including Notion date ranges), **currencies** (`$`, `€`, `£`, `₹`, US & EU decimal formats), **percentages**, **checkboxes**, **URLs**, **emails**, **multi-select tags**, **relations**, and **Kanban status order** (`Planned` → `In Progress` → `In Review` → `Done`).
- Strips Notion's duplicate top-of-file `Key: Value` property lines and injects clean typed **YAML frontmatter** into every row note.
- Creates **stub notes** for CSV-only rows that have no `.md` file yet so zero rows are lost.
- Generates authentic **Obsidian `.base`** files (compatible with Obsidian 1.9–1.15+) with `Table` (plus `Sum`/`Checked` summaries), `Kanban` (`groupBy` + `groupOrder`), and `Gallery` views.

### 2. UUID Surgery, Link Repair & Syntax Cleanup
- Recursively unpacks Notion's nested `Export-*.zip` archives and strips `__MACOSX` / `.DS_Store` noise.
- Strips 32-char hex UUIDs from every folder and filename while resolving sibling collisions (`Weekly Sync (2).md`) and truncating deep paths safely under 180 chars (preventing Windows 260-char path errors).
- Rewrites internal relative links and `notion.so` URLs (including query params & block fragments) into `[[wikilinks]]` or clean relative Markdown paths — while leaving fenced code blocks untouched.
- Flags unresolved / unexported pages in the **Health & Issues** diagnostics panel with exact 1-based line numbers.
- Converts `<aside>` callouts into native Obsidian `> [!tip]` / `> [!warning]` / `> [!note]` blocks and `<details>` toggles into collapsible `> [!abstract]-` callouts.
- Deduplicates identical multi-page synced blocks using canonical `^sync-*` anchors and transclusions.
- Consolidates scattered attachments into `assets/` with collision-safe names (`q1-mobile-refresh-untitled.png`) so distinct `Untitled.png` images never overwrite each other.

### 3. Three Output Presets (Switchable Without Re-Uploading)
| Preset | Best For | Databases Output | Links |
|---|---|---|---|
| **Obsidian Vault** | Obsidian 1.9–1.15+ users | Native `.base` YAML (`Table`, `Kanban`, `Gallery`) + YAML frontmatter | `[[Wikilinks]]` |
| **Clean Git Markdown** | GitHub wikis, static sites, editors | GFM summary tables (`<DB> - Table.md`) + clean frontmatter | Relative `.md` links |
| **AI / LLM Folder** | Claude Code, Cursor, Codex, RAG | Structured `databases.json` + `_index.md` + deduped notes | Relative `.md` links |

---

## Local Development

```bash
git clone https://github.com/mac-mango/vaultlift.git
cd vaultlift
npm install
npm run dev
```

### Scripts

```bash
npm run dev     # Start Vite dev server
npm run build   # Type-check and build production bundle
npm test        # Run Vitest unit + real-world torture tests (15 specs)
npm run lint    # Lint with Oxlint
```

---

## Architecture

- **Frontend:** React 19 + TypeScript + Vite + pure Vanilla CSS design tokens
- **Engine (`src/engine/`):** Pure TypeScript modules (`zipLoader`, `uuidMapper`, `csvParser`, `schemaInferrer`, `frontmatter`, `baseGenerator`, `markdownCleaner`, `pipeline`) running via `JSZip` + `js-yaml`
- **Worker (`src/worker/`):** Persistent ES Module Web Worker that clones source ZIP bytes before transfer (keeping preset switching & option re-runs instant) with transparent main-thread fallback

---

## License

MIT © 2026 [mac-mango](https://github.com/mac-mango) — see [LICENSE](./LICENSE).
