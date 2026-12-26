import { expect, test } from "bun:test";

// Exercise the real signal handlers in a child. Canvas returns no courses, so
// the backend never touches a real database or makes external requests.
async function startBackend(blockStartup = true) {
  const gate = Promise.withResolvers<void>();
  let requests = 0;
  const canvas = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch() {
      requests++;
      if (blockStartup || requests > 1) await gate.promise;
      return Response.json([]);
    },
  });
  const reservation = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const port = String(reservation.port);
  reservation.stop(true);
  const child = Bun.spawn([process.execPath, "index.ts"], {
    cwd: import.meta.dir + "/..",
    env: {
      ...process.env,
      PORT: port,
      NODE_ENV: "test",
      CANVAS_BASE_URL: canvas.url.origin,
      CANVAS_ACCESS_TOKEN: "test-token",
      SYNC_PASSWORD: "test-password",
      DATABASE_URL: "postgres://localhost:1/unused",
      CRON_INTERVAL: "0 0 1 1 *",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  let output = "";
  async function collect(stream: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    for await (const chunk of stream) output += decoder.decode(chunk);
  }
  const logs = Promise.all([collect(child.stdout), collect(child.stderr)]);
  async function waitFor(check: () => boolean) {
    const deadline = Date.now() + 3000;
    while (!check()) {
      if (child.exitCode !== null || Date.now() > deadline) {
        throw new Error("Unexpected backend state: " + output);
      }
      await Bun.sleep(10);
    }
  }
  return {
    child,
    url: "http://127.0.0.1:" + port,
    release: () => gate.resolve(),
    waitForRequests: (n: number) => waitFor(() => requests >= n),
    waitForLog: (text: string) => waitFor(() => output.includes(text)),
    async finish(code: number) {
      await waitFor(() => child.exitCode !== null);
      await logs;
      expect(child.exitCode).toBe(code);
      return output;
    },
    async [Symbol.asyncDispose]() {
      gate.resolve();
      if (child.exitCode === null) child.kill("SIGKILL");
      await child.exited;
      await canvas.stop(true);
    },
  };
}

test("first two interrupts drain startup sync without scheduling cron", async () => {
  await using app = await startBackend();
  await app.waitForRequests(1);
  app.child.kill("SIGINT");
  await app.waitForLog("Graceful shutdown started");
  app.child.kill("SIGINT");
  await app.waitForLog("once more");
  expect(app.child.exitCode).toBeNull();
  app.release();
  const logs = await app.finish(0);
  expect(logs).toContain("Synced 0 courses");
  expect(logs).not.toContain("Cron jobs initialized");
});

test("third interrupt forces exit even while Canvas is blocked", async () => {
  await using app = await startBackend();
  await app.waitForRequests(1);
  app.child.kill("SIGINT");
  await app.waitForLog("Graceful shutdown started");
  app.child.kill("SIGINT");
  await app.waitForLog("once more");
  app.child.kill("SIGINT");
  expect(await app.finish(130)).toContain("Forcing shutdown");
});

test("SIGTERM lets a manual sync finish and deliver its response", async () => {
  await using app = await startBackend(false);
  await app.waitForLog("Cron jobs initialized");
  const response = fetch(app.url + "/api/sync/all", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  await app.waitForRequests(2);
  app.child.kill("SIGTERM");
  await app.waitForLog("1 active sync");
  app.release();
  expect(await (await response).json()).toMatchObject({ success: true });
  await app.finish(0);
});

test("an abandoned manual request remains tracked alongside startup", async () => {
  await using app = await startBackend();
  await app.waitForRequests(1);
  const controller = new AbortController();
  const response = fetch(app.url + "/api/sync/all", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
    signal: controller.signal,
  }).catch(() => null);
  await app.waitForRequests(2);
  controller.abort();
  await response;
  app.child.kill("SIGINT");
  await app.waitForLog("2 active sync");
  app.release();
  const output = await app.finish(0);
  expect(output.match(/All courses synced successfully/g)).toHaveLength(2);
});
