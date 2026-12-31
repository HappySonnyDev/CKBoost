import { spawn } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

// Only these public image artifacts may enter the generated Function.
// Keep both the image and the extracted bytes pinned. Never use host libraries.
export const image = "hanssen0/ckb-ssri-server@sha256:fb7fe2465c7ee9930018042a01db0c4efdce9eab20a6f58ab1532a6f240a7a25";
export const files = {
  "/app/ssri-server": "317986556ba07f26f9897044fc0708bb3464c4de58e8c7b9bda421136f9fdf14",
  "/lib/ld-musl-x86_64.so.1": "42a4d78387ad7ddbf75a1906d1540f43be782456fe7b8eec0efc9bd7d8101345",
  "/usr/lib/libssl.so.3": "7adbac939206d75eef63e9017d32f88e2e33503cc024a2c9b62e5dafcfbc3cb2",
  "/usr/lib/libcrypto.so.3": "21e33937ed7a12f965ad423a722251783df2506539873dbd49f94933a2cf1c31",
  "/usr/lib/libgcc_s.so.1": "2298274ad3316109d6e895083398e220f16fbdd12957c4afcc9af8849e734151",
  "/etc/ssl/certs/ca-certificates.crt": "756cdfe4c3affc2e460278cc65ab01f67c3f4fc05d43fc683d7ebbdeb644e5f4",
};
export function verify(path, bytes) {
  if (createHash("sha256").update(bytes).digest("hex") !== files[path]) {
    throw Error("SSRI artifact mismatch.");
  }
}

async function unpack(dir) {
  for (const path of Object.keys(files)) {
    const bytes = gunzipSync(Buffer.from(__QA_BINARIES[path], "base64"), { maxOutputLength: 12 * 1024 * 1024 });
    verify(path, bytes);
    await writeFile(join(dir, path.split("/").pop()), bytes, { flag: "wx", mode: 0o700 });
  }
}

function listening(port) {
  return new Promise(resolve => {
    const socket = connect({ host: "127.0.0.1", port, timeout: 100 });
    function done(ready) {
      socket.destroy();
      resolve(ready);
    }
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

// Each invocation has a fresh working directory and exactly one local process.
// Its environment omits all function credentials, tokens and proxy settings.
export async function executeNative(payload, signal) {
  if (process.platform !== "linux" || process.arch !== "x64" || typeof __QA_BINARIES === "undefined") {
    throw Error("Incompatible executor host.");
  }
  const dir = await mkdtemp("/tmp/ckboost-ssri-");
  let child;
  try {
    await unpack(dir);
    const port = randomInt(20000, 60000);
    const address = "127.0.0.1:" + port;
    const endpoint = "https://testnet.ckb.dev/";
    const config = 'ckb_rpc = "' + endpoint + '"\nserver_addr = "' + address + '"\nscript_debug = false\n';
    await writeFile(join(dir, "config.toml"), config, { flag: "wx", mode: 0o600 });
    signal.throwIfAborted();
    child = spawn(join(dir, "ld-musl-x86_64.so.1"), ["--library-path", dir, join(dir, "ssri-server")], {
      cwd: dir, stdio: ["ignore", "pipe", "ignore"],
      env: { SSL_CERT_FILE: join(dir, "ca-certificates.crt"), RUST_LOG: "off", TOKIO_WORKER_THREADS: "1" },
    });
    let text = "", stopped = false;
    child.stdout.on("data", chunk => { if (text.length < 512) text += chunk.toString("utf8").slice(0, 512); });
    child.on("error", () => { stopped = true; });
    child.once("exit", () => { stopped = true; });
    const deadline = performance.now() + 3500;
    for (;;) {
      signal.throwIfAborted();
      if (stopped || performance.now() > deadline) throw Error("Unavailable QA executor.");
      if (text.includes("Listening on: " + address + "\n") && text.includes("CKB RPC URI: " + endpoint + "\n") &&
          text.includes("Script debug disabled") && await listening(port) && !stopped) break;
      await wait(25, undefined, { signal });
    }
    const response = await fetch("http://" + address, {
      method: "POST", redirect: "error", headers: { "content-type": "application/json" },
      body: JSON.stringify(payload), signal,
    });
    if (!response.ok || stopped) throw Error("Executor failure.");
    return await readJson(response.body);
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true });
  }
}

export const limit = 2 * 1024 * 1024;

export async function readJson(stream) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > limit) throw new RangeError("Payload too large.");
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}
