import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ITEMS_FILE = path.join(__dirname, "data", "items.json");

const mode = process.argv[2];

if (mode === "--list-pending") {
  const items = JSON.parse(fs.readFileSync(ITEMS_FILE, "utf8"));
  const pending = items
    .filter((it) => !it.aiCurated)
    .slice(0, 60)
    .map((it) => ({
      id: it.id,
      category: it.category,
      sourceName: it.sourceName,
      dateKey: it.dateKey,
      title: it.title,
      summary: it.summary,
    }));
  console.log(JSON.stringify({ totalItems: items.length, pendingCount: items.filter((it) => !it.aiCurated).length, batch: pending }, null, 2));
} else if (mode === "--apply" && process.argv[3]) {
  const patchPath = process.argv[3];
  const updates = JSON.parse(fs.readFileSync(patchPath, "utf8"));
  const items = JSON.parse(fs.readFileSync(ITEMS_FILE, "utf8"));
  const map = new Map(updates.map((u) => [u.id, u]));
  let kept = 0;
  let dropped = 0;
  for (const it of items) {
    const u = map.get(it.id);
    if (!u) continue;
    it.aiCurated = true;
    it.keep = Boolean(u.keep);
    if (it.keep) {
      if (u.titleZh) it.titleZh = String(u.titleZh).trim();
      if (u.summaryZh) it.summaryZh = String(u.summaryZh).trim();
      it.rating = Math.min(5, Math.max(1, Number(u.rating) || 3));
      kept++;
    } else {
      it.rating = 1;
      dropped++;
    }
  }
  fs.writeFileSync(ITEMS_FILE, JSON.stringify(items, null, 2), "utf8");
  console.log(JSON.stringify({ ok: true, applied: kept + dropped, kept, dropped }));
} else {
  console.error("Usage: node curate_cli.mjs --list-pending | --apply <patch.json>");
  process.exit(1);
}
