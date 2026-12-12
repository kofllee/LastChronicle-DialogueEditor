// Runs the game's importer check off the main thread, so typing never waits for it (see src/lib/engine.ts).
const base = self.location.href.replace(/engine-worker\.js.*$/, "");
const ready = (async () => {
  const { dotnet } = await import(`${base}engine/_framework/dotnet.js`);
  const runtime = await dotnet.create();
  const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
  return exports.Api;
})();

// addEventListener, not onmessage: the .NET runtime sets its own onmessage once it starts.
self.addEventListener("message", async (e) => {
  const { id, sheets } = e.data;
  try {
    const api = await ready;
    self.postMessage({ id, result: api.Validate(sheets) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
});
