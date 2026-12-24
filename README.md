# VaultLift

**100% client-side Notion Export (`.zip`) → Clean Obsidian Vault (with working `.base` Databases), Git Markdown, or AI/LLM Knowledge Folder.**

Your files never leave your browser. All unzipping, CSV schema inference, link rewriting, synced-block deduplication, asset consolidation, and ZIP repackaging execute locally in a Web Worker.

## What VaultLift Fixes

- **Database Resurrection:** Pairs Notion `_all.csv` databases with their row notes, infers column types (dates, currencies, percentages, checkboxes, multi-select tags, relations, Kanban status order), strips Notion's duplicate top property lines, injects clean YAML frontmatter, creates stub notes for CSV-only rows, and generates native **Obsidian `.base`** files (`Table`, `Kanban`, and `Gallery` views).
- **UUID Surgery & Link Repair:** Strips 32-character Notion hex UUIDs from folders and filenames, resolves sibling filename collisions (`Weekly Sync (2).md`), enforces safe cross-platform path lengths (preventing Windows 260-char failures), rewrites internal links and Notion URLs to `[[wikilinks]]` or relative Markdown links, and reports broken links with exact 1-based line numbers.
- **Asset & Syntax Cleanup:** Unpacks nested `Export-*.zip` archives automatically, consolidates scattered attachment folders into `assets/` with collision-safe names, converts `<aside>` callouts to `> [!type]` and `<details>` toggles to collapsible callouts, and deduplicates repeated multi-page synced blocks.
- **3 Export Presets:** Switch seamlessly without re-uploading between **Obsidian Vault + `.base`**, **Clean Git Markdown**, and **AI / LLM Knowledge Folder** (`databases.json` + `_index.md`).

## Quick Start

```bash
npm install
npm run dev
```

Or click **"Try with Sample Notion Export"** in the UI to inspect a realistic nested export immediately.

## Scripts

```bash
npm run dev     # Start local Vite development server
npm run build   # Type-check and build production bundle
npm test        # Run Vitest migration pipeline test suite
npm run lint    # Lint with Oxlint
```

## Tech Stack

- **React 19 + TypeScript + Vite** (pure Vanilla CSS design system)
- **JSZip** for client-side nested ZIP unpacking & repackaging
- **js-yaml** for frontmatter and Obsidian `.base` YAML serialization
- **Web Workers** with non-detaching `Uint8Array` cloning & automatic main-thread fallback
