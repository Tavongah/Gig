/**
 * Loads app.config.ts and prints only the resolved API target.
 * Does not call the network. Used by test-api-host-guard.ts.
 */
let fetched = 0;
globalThis.fetch = (async () => {
  fetched += 1;
  throw new Error("network disabled");
}) as typeof fetch;

async function main() {
  try {
    const loaded = await import("../app.config.ts");
    const extra = loaded.default.expo.extra as { apiUrl?: string; appEnv?: string };
    console.log(JSON.stringify({ ok: true, apiUrl: extra.apiUrl ?? "", appEnv: extra.appEnv ?? "", fetched }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ ok: false, message, fetched }));
  }
}

void main();
