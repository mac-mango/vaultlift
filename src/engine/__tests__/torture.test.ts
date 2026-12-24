import JSZip from 'jszip';
import { load as yamlLoad } from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { runMigration } from '../pipeline';
import { DEFAULT_OPTIONS_BY_PRESET } from '../types';

const TINY_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('VaultLift real-world Notion torture tests', () => {
  it('handles emojis, Unicode/CJK/Hindi filenames, Notion URL query params/fragments, and ignores code blocks', async () => {
    const zip = new JSZip();
    const uHome = '11111111111111111111111111111111';
    const uCafe = '22222222222222222222222222222222';
    const uJp = '33333333333333333333333333333333';
    const uHi = '44444444444444444444444444444444';

    zip.file(
      `🚀 Hub ${uHome}.md`,
      [
        '# 🚀 Hub',
        '',
        `See [Café notes](https://www.notion.so/acme/Cafe-Resume-${uCafe}?pvs=4#99887766) and [JP](%F0%9F%93%9A%20Docs%20${uHome}/%E6%97%A5%E6%9C%AC%E8%AA%9E%E3%83%8E%E3%83%BC%E3%83%88%20${uJp}.md).`,
        `Also check [Hindi](%F0%9F%93%9A%20Docs%20${uHome}/%E0%A4%A8%E0%A5%8B%E0%A4%9F%E0%A5%8D%E0%A4%B8%20${uHi}.md).`,
        '',
        'Inline code `[fake](does-not-exist.md)` must stay untouched.',
        '',
        '```markdown',
        '[also-fake](not-a-real-file.md)',
        'https://www.notion.so/deadbeefdeadbeefdeadbeefdeadbeef',
        '```',
      ].join('\n'),
    );

    zip.file(`📚 Docs ${uHome}/Café & Résumé ${uCafe}.md`, '# Café & Résumé\n\nAccent check.');
    zip.file(`📚 Docs ${uHome}/日本語ノート ${uJp}.md`, '# 日本語ノート\n\nTokyo notes.');
    zip.file(`📚 Docs ${uHome}/नोट्स ${uHi}.md`, '# नोट्स\n\nIndia notes.');

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const res = await runMigration(bytes, 'unicode-test.zip', DEFAULT_OPTIONS_BY_PRESET.obsidian);

    expect(res.stats.brokenLinksFound).toBe(0);
    expect(res.stats.linksRepaired).toBe(3);

    const hub = res.files.find((f) => f.outputPath === '🚀 Hub.md');
    expect(hub).toBeDefined();
    expect(hub!.outputContent).toContain('[[Café & Résumé|Café notes]]');
    expect(hub!.outputContent).toContain('[[日本語ノート|JP]]');
    expect(hub!.outputContent).toContain('[[नोट्स|Hindi]]');
    // Code blocks & inline code must remain untouched
    expect(hub!.outputContent).toContain('`[fake](does-not-exist.md)`');
    expect(hub!.outputContent).toContain('[also-fake](not-a-real-file.md)');
  });

  it('handles deeply nested sub-databases, special YAML chars in DB names, EU/INR currencies, date ranges, and tricky CSV cells', async () => {
    const zip = new JSZip();
    const uEng = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';
    const uDb = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2';
    const uRow1 = 'ccccccccccccccccccccccccccccccc3';
    const uRow2 = 'ddddddddddddddddddddddddddddddd4';
    const uRel1 = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee5';
    const uRel2 = 'fffffffffffffffffffffffffffffff6';

    const dbFolder = `Company ${uEng}/Engineering ${uEng}/Q1: Goals & "KPIs"! ${uDb}`;
    const csvPath = `Company ${uEng}/Engineering ${uEng}/Q1: Goals & "KPIs"! ${uDb}_all.csv`;

    const csv = [
      '\uFEFFName,Status,Budget EU,Budget INR,Delta,Timeline,Partners,Notes',
      `"Ship ""Alpha"" Release",In Progress,"€1.250,50","₹45,000",-12.5%,"Dec 24, 2026 → Jan 5, 2027","Acme, Inc. (HQ) (https://www.notion.so/Acme-Inc-${uRel1}), Beta (v2) (https://www.notion.so/Beta-v2-${uRel2})","Line 1\nLine 2, with comma"`,
      `"Empty Fields Row",Done,"€500,00","₹12,000",100%,"Jan 10, 2027","","Simple note"`,
    ].join('\r\n');

    zip.file(csvPath, csv);
    zip.file(`${dbFolder}/Ship Alpha Release ${uRow1}.md`, '# Ship "Alpha" Release\n\nStatus: In Progress\n\nBody text.');
    zip.file(`${dbFolder}/Empty Fields Row ${uRow2}.md`, '# Empty Fields Row\n\nBody.');
    zip.file(`Partners ${uEng}/Acme, Inc. (HQ) ${uRel1}.md`, '# Acme, Inc. (HQ)\n\nPartner.');
    zip.file(`Partners ${uEng}/Beta (v2) ${uRel2}.md`, '# Beta (v2)\n\nPartner 2.');

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const res = await runMigration(bytes, 'nested-db.zip', DEFAULT_OPTIONS_BY_PRESET.obsidian);

    expect(res.databases).toHaveLength(1);
    const db = res.databases[0];
    expect(db.baseFilePath).toBeDefined();
    expect(db.baseFilePath).toMatch(/^Company\/Engineering\/.+\.base$/);
    expect(db.baseYaml).toBeDefined();

    // Must parse cleanly as valid YAML despite quotes, colons, and `!` in DB name
    const parsedBase = yamlLoad(db.baseYaml!) as Record<string, unknown>;
    expect(parsedBase).toBeTruthy();
    expect(Array.isArray(parsedBase.views)).toBe(true);

    // Check coerced numeric EU/INR currencies, negative percent, ISO start date, and both relations
    const row1 = db.rows[0];
    expect(row1.properties.budget_eu).toBe(1250.5);
    expect(row1.properties.budget_inr).toBe(45000);
    expect(row1.properties.delta).toBe(-12.5);
    expect(row1.properties.timeline).toBe('2026-12-24');
    expect(row1.properties.partners).toEqual(['[[Acme, Inc. (HQ)]]', '[[Beta (v2)]]']);
    expect(row1.properties.notes).toBe('Line 1\nLine 2, with comma');
  });

  it('handles headers-only empty CSVs, 0-byte markdown files, and rejects corrupted archives cleanly', async () => {
    const zip = new JSZip();
    const uEmpty = '99999999999999999999999999999991';
    zip.file(`Empty DB ${uEmpty}_all.csv`, 'Name,Status,Budget\n');
    zip.file(`Blank Note ${uEmpty}.md`, '');

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const res = await runMigration(bytes, 'empty-edge.zip', DEFAULT_OPTIONS_BY_PRESET.obsidian);

    expect(res.databases).toHaveLength(1);
    expect(res.databases[0].rows).toHaveLength(0);
    expect(res.databases[0].baseYaml).toBeDefined();
    expect(() => yamlLoad(res.databases[0].baseYaml!)).not.toThrow();

    const blank = res.files.find((f) => f.outputPath === 'Blank Note.md');
    expect(blank).toBeDefined();

    // Corrupted non-ZIP bytes should reject cleanly
    const garbage = new TextEncoder().encode('this is not a zip file at all');
    await expect(
      runMigration(garbage, 'broken.zip', DEFAULT_OPTIONS_BY_PRESET.obsidian),
    ).rejects.toThrow();
  });

  it('handles a 200-note + 4-database + 40-asset export quickly with zero lost files', async () => {
    const zip = new JSZip();
    const dbCount = 4;
    const rowsPerDb = 50;

    for (let d = 0; d < dbCount; d++) {
      const dbUuid = `${d}`.repeat(32);
      const dbName = `Database ${d + 1}`;
      const csvLines = ['Name,Status,Points,Active'];
      const statuses = ['Planned', 'In Progress', 'In Review', 'Done'];

      for (let r = 0; r < rowsPerDb; r++) {
        const rowUuid = `${d.toString(16).padStart(2, '0')}${r.toString(16).padStart(30, '0')}`;
        const title = `Item ${d + 1}-${r + 1}`;
        const status = statuses[r % statuses.length];
        csvLines.push(`${title},${status},${(r + 1) * 10},${r % 2 === 0 ? 'Yes' : 'No'}`);

        const imgRef =
          r < 10 ? `\n\n![chart](Item%20${d + 1}-${r + 1}%20${rowUuid}/Untitled.png)` : '';
        zip.file(
          `${dbName} ${dbUuid}/${title} ${rowUuid}.md`,
          `# ${title}\n\nStatus: ${status}\nPoints: ${(r + 1) * 10}\n\nDetails for ${title}.${imgRef}`,
        );
        if (r < 10) {
          zip.file(`${dbName} ${dbUuid}/${title} ${rowUuid}/Untitled.png`, TINY_PNG_BYTES);
        }
      }

      zip.file(`${dbName} ${dbUuid}_all.csv`, csvLines.join('\n'));
    }

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const start = performance.now();
    const res = await runMigration(bytes, 'stress-200.zip', DEFAULT_OPTIONS_BY_PRESET.obsidian);
    const elapsed = performance.now() - start;

    expect(res.databases).toHaveLength(4);
    expect(res.stats.rowsEnriched).toBe(200);
    expect(res.stats.assetsConsolidated).toBe(40);
    expect(res.stats.brokenLinksFound).toBe(0);
    expect(elapsed).toBeLessThan(5000);

    // Verify all 40 Untitled.png files survived with unique paths in output ZIP
    const outZip = await JSZip.loadAsync(res.outputZipBytes);
    const assetKeys = Object.keys(outZip.files).filter(
      (k) => k.startsWith('assets/') && k.endsWith('.png'),
    );
    expect(assetKeys).toHaveLength(40);
  });
});
