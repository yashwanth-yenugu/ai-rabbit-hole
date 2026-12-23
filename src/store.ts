// DropStore adapter: KV behind the DropStore interface. Key naming
// lives here only; callers ask for the latest drop or last status.
import { SEED_DATE, SEED_FINDS } from "./seed";
import type { Drop, DropStore, Env, RefreshStatus } from "./types";

export function kvStore(kv: Env["RABBIT_HOLE"]): DropStore {
  return {
    async latest() {
      const raw = kv && (await kv.get("drop:latest", { cacheTtl: 60 }));
      if (!raw) return null;
      const drop = JSON.parse(raw);
      return drop && drop.date && Array.isArray(drop.finds) && drop.finds.length ? drop : null;
    },
    async publish(drop) {
      await kv.put("drop:latest", JSON.stringify(drop));
      await kv.put("drop:" + drop.isoDate, JSON.stringify(drop));
    },
    async recordStatus(status) {
      await kv.put("status:last-run", JSON.stringify(status));
    },
    async lastStatus() {
      const raw = kv && (await kv.get("status:last-run"));
      return raw ? (JSON.parse(raw) as RefreshStatus) : null;
    },
  };
}

export async function currentDrop(env: Env): Promise<Drop> {
  try {
    const drop = await kvStore(env.RABBIT_HOLE).latest();
    if (drop) return drop;
  } catch (err) { console.log("kv read failed", String(err)); }
  return { isoDate: "2026-12-22", date: SEED_DATE, finds: SEED_FINDS, seed: true };
}
