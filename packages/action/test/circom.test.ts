import { createHash } from "node:crypto";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { ensureCircom } from "../src/circom.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function serve(bytes: Buffer): Promise<string> {
  const server = createServer((_req, res) => res.end(bytes));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/circom`;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const NO_CIRCOM = { PATH: "/nonexistent" };
const linuxX64 = process.platform === "linux" && process.arch === "x64";

describe("ensureCircom", () => {
  test("CIRCOM_PATH wins", async () => {
    expect(await ensureCircom({ CIRCOM_PATH: "/opt/circom" })).toBe("/opt/circom");
  });

  test.runIf(linuxX64)("a download whose checksum does not match is rejected and removed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "circom-dl-"));
    const url = await serve(Buffer.from("not circom"));
    await expect(ensureCircom(NO_CIRCOM, { url, sha256: "0".repeat(64), dir })).rejects.toThrow("checksum mismatch");
    expect(await readdir(dir)).toEqual([]);
  });

  test.runIf(linuxX64)("a matching download is installed executable", async () => {
    const dir = await mkdtemp(join(tmpdir(), "circom-dl-"));
    const bytes = Buffer.from("#!/bin/sh\necho circom compiler 2.2.3\n");
    const url = await serve(bytes);
    const path = await ensureCircom(NO_CIRCOM, { url, sha256: sha(bytes), dir });
    expect(path).toBe(join(dir, "circom"));
    expect((await stat(path)).mode & 0o111).not.toBe(0);
  });
});
