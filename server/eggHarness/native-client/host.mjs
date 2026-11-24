import { createInterface } from "node:readline";

/** Bind browser navigation and allow the parent to drain the complete Host on shutdown. */
export function apply(ctx) {
  const input = createInterface({ input: process.stdin });
  let stopping = false;
  let disposed = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try { await ctx.root.fiber.dispose(); process.exit(0); }
    catch { process.exit(1); }
  };
  input.on("line", line => { if (line === "eggist-shutdown") stop(); });
  input.on("close", () => { if (!disposed) stop(); });
  ctx.on("dispose", () => { disposed = true; input.close(); });
}
