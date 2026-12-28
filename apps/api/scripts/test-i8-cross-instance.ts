/**
 * Checkpoint I8.4: two isolated loopback API processes, same DB, isolated Redis.
 * Courier connects to A. Admin suspends via B. Assert A revokes.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-i8-cross-instance.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { io as ioClient, type Socket } from "socket.io-client";

const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const PORT_A = 41080;
const PORT_B = 41081;

function waitForListen(child: ChildProcess, port: number, bucket: { text: string }): Promise<void> {
  return new Promise((resolveWait, reject) => {
    const timer = setTimeout(() => reject(new Error(`API on ${port} did not listen`)), 25000);
    let seen = false;
    const onData = (buf: Buffer) => {
      const text = buf.toString("utf8").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
      bucket.text += text;
      if (!seen && text.includes(`127.0.0.1:${port}`)) {
        seen = true;
        clearTimeout(timer);
        resolveWait();
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => {
      if (seen) return;
      clearTimeout(timer);
      reject(new Error(`API on ${port} exited ${code}`));
    });
  });
}

function startApi(port: number): ChildProcess {
  return spawn("npx", ["tsx", "scripts/local-loopback-api.ts"], {
    cwd: resolve(here, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      BIGIE_ENABLED: "",
      BIGIE_PILOT_USER_IDS: ""
    },
    shell: true,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function stopChild(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  child.kill("SIGTERM");
}

function connectSocket(port: number, token: string): Socket {
  return ioClient(`http://127.0.0.1:${port}`, {
    auth: { token },
    transports: ["websocket"],
    reconnection: false,
    timeout: 8000
  });
}

function once(socket: Socket, event: string, ms = 8000): Promise<unknown> {
  return new Promise((resolveOnce, reject) => {
    const timer = setTimeout(() => reject(new Error(`socket ${event} timeout`)), ms);
    socket.once(event, (payload: unknown) => {
      clearTimeout(timer);
      resolveOnce(payload);
    });
  });
}

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const stamp = Date.now();
  const createdUsers: string[] = [];
  const children: ChildProcess[] = [];

  async function makeUser(label: string, roles: Array<"CLIENT" | "WORKER" | "ADMIN">, extra: Record<string, unknown> = {}) {
    const row = await prisma.user.create({
      data: {
        email: `i8x-${stamp}-${label}@example.com`,
        fullName: `I8X ${label}`,
        passwordHash: "i8x-hash",
        roles,
        defaultRole: roles[0]!,
        accountStatus: "ACTIVE",
        emailVerified: true,
        profileCompleted: true,
        ...extra
      }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await makeUser("admin", ["ADMIN"]);
  const workerOnly = await makeUser("worker", ["WORKER"], {
    workerProfile: {
      create: {
        bio: "i8x worker",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Courier",
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "APPROVED"
      }
    }
  });
  const dual = await makeUser("dual", ["CLIENT", "WORKER"], {
    workerProfile: {
      create: {
        bio: "i8x dual",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Courier",
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "APPROVED"
      }
    }
  });

  let childA: ChildProcess | undefined;
  let childB: ChildProcess | undefined;
  const logA = { text: "" };
  const logB = { text: "" };
  try {
    childA = startApi(PORT_A);
    childB = startApi(PORT_B);
    children.push(childA, childB);
    await Promise.all([waitForListen(childA, PORT_A, logA), waitForListen(childB, PORT_B, logB)]);
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
    check("two isolated loopback APIs listening");

    const workerToken = issueToken(workerOnly);
    const dualToken = issueToken(dual);
    const adminToken = issueToken(admin);

    const dualOnA = connectSocket(PORT_A, dualToken);
    const dualOnB = connectSocket(PORT_B, dualToken);
    await Promise.all([once(dualOnA, "connect"), once(dualOnB, "connect")]);
    await new Promise((resolveWait) => setTimeout(resolveWait, 300));
    const dualDroppedA = once(dualOnA, "disconnect", 12000);
    const dualDroppedB = once(dualOnB, "disconnect", 12000);
    const globalSuspend = await fetch(`http://127.0.0.1:${PORT_B}/v1/admin/accounts/${dual.id}/suspend`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reason: "i8 cross-instance suspension" })
    });
    assert.equal(globalSuspend.status, 200, `global suspend via B ${globalSuspend.status}`);
    const dualBOutcome = await Promise.race([
      dualDroppedB.then(() => "dropped" as const),
      new Promise<"timeout">((resolveWait) => setTimeout(() => resolveWait("timeout"), 12000))
    ]);
    const dualAOutcome = await Promise.race([
      dualDroppedA.then(() => "dropped" as const),
      new Promise<"timeout">((resolveWait) => setTimeout(() => resolveWait("timeout"), 12000))
    ]);
    const denied = await fetch(`http://127.0.0.1:${PORT_A}/v1/account/capabilities`, {
      headers: { authorization: `Bearer ${dualToken}` }
    });
    assert.ok(denied.status === 403 || denied.status === 401, `A HTTP after global ${denied.status}`);
    const oldReconnect = connectSocket(PORT_A, dualToken);
    const oldOutcome = await Promise.race([
      once(oldReconnect, "connect").then(() => "connected"),
      once(oldReconnect, "connect_error").then(() => "denied"),
      new Promise<"denied">((resolveWait) => setTimeout(() => resolveWait("denied"), 4000))
    ]);
    oldReconnect.disconnect();
    dualOnA.disconnect();
    dualOnB.disconnect();
    assert.equal(dualBOutcome, "dropped", "same-process global suspend must drop socket on B");
    assert.equal(dualAOutcome, "dropped", "cross-instance global suspend must drop socket on A");
    assert.equal(oldOutcome, "denied");
    check("global suspend on B drops sockets on A and B, HTTP on A denied, old-token reconnect denied");

    const socketA = connectSocket(PORT_A, workerToken);
    await once(socketA, "connect");
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    assert.equal(socketA.connected, true);
    const dropped = once(socketA, "disconnect", 12000);
    const suspend = await fetch(`http://127.0.0.1:${PORT_B}/v1/admin/workers/${workerOnly.id}/suspend`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reason: "i8x courier" })
    });
    assert.equal(suspend.status, 200, `suspend via B ${suspend.status}`);
    await dropped;
    assert.equal(socketA.connected, false);
    socketA.disconnect();
    check("courier-only suspend on B drops worker-only socket on A");

    const sessionUser = await makeUser("session", ["CLIENT"]);
    const tokenA = issueToken(sessionUser);
    const tokenB = issueToken(sessionUser);
    const socketTokenAOnA = connectSocket(PORT_A, tokenA);
    const socketTokenAOnB = connectSocket(PORT_B, tokenA);
    const socketTokenBOnA = connectSocket(PORT_A, tokenB);
    await Promise.all([
      once(socketTokenAOnA, "connect"),
      once(socketTokenAOnB, "connect"),
      once(socketTokenBOnA, "connect")
    ]);
    const tokenADroppedOnA = once(socketTokenAOnA, "disconnect", 12000);
    const tokenADroppedOnB = once(socketTokenAOnB, "disconnect", 12000);
    const logoutAViaB = await fetch(`http://127.0.0.1:${PORT_B}/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenA}`, "x-duts-test-ns": `i8x-logout-${stamp}` }
    });
    assert.equal(logoutAViaB.status, 200, `logout A via B ${logoutAViaB.status}`);
    const droppedAOnA = await Promise.race([
      tokenADroppedOnA.then(() => "dropped" as const),
      new Promise<"timeout">((resolveWait) => setTimeout(() => resolveWait("timeout"), 12000))
    ]);
    const droppedAOnB = await Promise.race([
      tokenADroppedOnB.then(() => "dropped" as const),
      new Promise<"timeout">((resolveWait) => setTimeout(() => resolveWait("timeout"), 12000))
    ]);
    const httpAOnA = await fetch(`http://127.0.0.1:${PORT_A}/v1/auth/me`, {
      headers: { authorization: `Bearer ${tokenA}`, "x-duts-test-ns": `i8x-logout-${stamp}` }
    });
    const httpAOnB = await fetch(`http://127.0.0.1:${PORT_B}/v1/auth/me`, {
      headers: { authorization: `Bearer ${tokenA}`, "x-duts-test-ns": `i8x-logout-${stamp}` }
    });
    const httpBOnA = await fetch(`http://127.0.0.1:${PORT_A}/v1/auth/me`, {
      headers: { authorization: `Bearer ${tokenB}`, "x-duts-test-ns": `i8x-logout-${stamp}` }
    });
    assert.equal(httpAOnA.status, 401, `token A HTTP on A ${httpAOnA.status}`);
    assert.equal(httpAOnB.status, 401, `token A HTTP on B ${httpAOnB.status}`);
    assert.equal(httpBOnA.status, 200, `token B HTTP on A ${httpBOnA.status}`);
    assert.equal(droppedAOnA, "dropped", "token A socket must drop on instance A");
    assert.equal(droppedAOnB, "dropped", "token A socket must drop on instance B");
    assert.equal(socketTokenBOnA.connected, true, "token B socket stays");
    const reconnectA = connectSocket(PORT_A, tokenA);
    const reconnectOutcome = await Promise.race([
      once(reconnectA, "connect").then(() => "connected"),
      once(reconnectA, "connect_error").then(() => "denied"),
      new Promise<"denied">((resolveWait) => setTimeout(() => resolveWait("denied"), 4000))
    ]);
    reconnectA.disconnect();
    socketTokenAOnA.disconnect();
    socketTokenAOnB.disconnect();
    socketTokenBOnA.disconnect();
    assert.equal(reconnectOutcome, "denied");
    check("logout A via B denylists token A on both instances; token B and its socket stay");
  } catch (error) {
    const hint = `A logs subscribed=${logA.text.includes("access-revoke subscribed")} received=${logA.text.includes("access-revoke received")} fetched=${/\brevoke fetched=\d+/.test(logA.text)} | B subscribed=${logB.text.includes("access-revoke subscribed")} received=${logB.text.includes("access-revoke received")} fetched=${/\brevoke fetched=\d+/.test(logB.text)} published=${/\brevoke published=\d+/.test(logB.text)}`;
    const message = error instanceof Error ? error.message : "cross-instance failed";
    throw new Error(`${message} :: ${hint}`);
  } finally {
    for (const child of children) {
      stopChild(child);
    }
    if (createdUsers.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUsers } } });
      await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: createdUsers } } });
      await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }

  console.log(`I8 cross-instance passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "cross-instance failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
