// Future Vest — The AI Rabbit Hole (public edition)
// A daily-drop page inspired by Yashwanth's private AI Rabbit Hole space.
// Hono on Cloudflare Workers (the framework Cloudflare's Workers guides
// recommend for API/page Workers). A Cron Trigger gathers fresh AI finds
// from public sources, curates them with Workers AI, and stores the drop
// in KV; the seed drop is only a fallback so the page never goes blank.

import { Hono } from "hono";
import { page } from "./render";
import { currentDrop, refresh } from "./refresh";
import type { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

// www -> apex, preserving path and query.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname === "www.futurevest.online") {
    url.hostname = "futurevest.online";
    return c.redirect(url.toString(), 301);
  }
  await next();
});

app.get("/health", async (c) => {
  const drop = await currentDrop(c.env);
  let lastRun: unknown = null;
  try {
    const raw = c.env.RABBIT_HOLE && (await c.env.RABBIT_HOLE.get("status:last-run"));
    if (raw) lastRun = JSON.parse(raw);
  } catch {
    /* health stays up even if status is unreadable */
  }
  return c.json({
    ok: true,
    worker: "futurevest-rabbit-hole",
    drop: drop.date,
    finds: drop.finds.length,
    seed: Boolean(drop.seed),
    automation: {
      cron: "daily 08:50 and 09:50 IST",
      workersAi: Boolean(c.env.AI),
      lastRun,
    },
  });
});

app.get("/api/finds", async (c) => {
  const drop = await currentDrop(c.env);
  c.header("access-control-allow-origin", "*");
  c.header("cache-control", "public, max-age=3600");
  return c.json({ drop: drop.date, finds: drop.finds });
});

app.get("/", async (c) => {
  const drop = await currentDrop(c.env);
  c.header("cache-control", "public, max-age=300");
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "strict-origin-when-cross-origin");
  return c.html(page(drop.date, drop.finds));
});

app.notFound((c) => c.text("Down the wrong hole. Try /", 404));

export default {
  fetch: app.fetch,

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(refresh(env));
  },
};
