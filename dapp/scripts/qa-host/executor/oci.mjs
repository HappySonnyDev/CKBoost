// Build-time only, for Linux builders without a Docker daemon. The reviewed
// image is a single-platform schema 2 manifest. Do not follow tags or choose
// layers from an unverified directory listing.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { files, image } from "./native.mjs";

const repository = "hanssen0/ckb-ssri-server";
const manifestType = "application/vnd.docker.distribution.manifest.v2+json";
const layers = [
  ["/lib/ld-musl-x86_64.so.1", "/usr/lib/libssl.so.3", "/usr/lib/libcrypto.so.3", "/etc/ssl/certs/ca-certificates.crt"],
  ["/usr/lib/libgcc_s.so.1"],
  ["/app/ssri-server"],
];
const MiB = 1024 * 1024;

function download(url, input, maxBuffer) {
  // -q disables .curlrc. Anonymous pull authorization travels via stdin,
  // never argv. Do not forward credentials to a CDN on cross-host redirects.
  try {
    return execFileSync("curl", [
      "-q", "--fail", "--silent", "--show-error", "--proto", "=https", "--proto-redir", "=https",
      "--location", "--max-redirs", "3", "--connect-timeout", "12", "--max-time", "45",
      "--retry", "2", "--retry-max-time", "70", "--header", "@-", url,
    ], { input, maxBuffer, timeout: 120000, stdio: "pipe" });
  } catch {
    throw Error("Unable to download the public QA image from Docker Hub.");
  }
}

function registry() {
  const url = "https://auth.docker.io/token?service=registry.docker.io&scope=repository:" + repository + ":pull";
  const { token } = JSON.parse(download(url, "", 64 * 1024));
  if (typeof token !== "string" || !/^[a-zA-Z0-9._~-]+$/.test(token)) throw Error("Invalid Docker Hub pull response.");
  const input = "Authorization: Bearer " + token + "\nAccept: " + manifestType + "\n";
  return (kind, digest, limit) => download(
    "https://registry-1.docker.io/v2/" + repository + "/" + kind + "/" + digest, input, limit,
  );
}

export function extractOci(read = registry()) {
  function checked(kind, descriptor, limit) {
    const { digest, size } = descriptor;
    if (!/^sha256:[a-f0-9]{64}$/.test(digest) ||
        (kind === "blobs" && (!Number.isSafeInteger(size) || size <= 0 || size > limit))) {
      throw Error("Invalid QA image descriptor.");
    }
    const bytes = read(kind, digest, limit);
    if (bytes.length > limit || (size !== undefined && size !== bytes.length) ||
        "sha256:" + createHash("sha256").update(bytes).digest("hex") !== digest) {
      throw Error("QA image digest or size mismatch.");
    }
    return bytes;
  }
  const [name, digest] = image.split("@");
  if (name !== repository) throw Error("Review QA image repository.");
  const manifest = JSON.parse(checked("manifests", { digest }, MiB));
  if (manifest.schemaVersion !== 2 || manifest.mediaType !== manifestType || manifest.layers.length !== 4) {
    throw Error("Review QA image manifest.");
  }
  const config = JSON.parse(checked("blobs", manifest.config, MiB));
  if (config.os !== "linux" || config.architecture !== "amd64") throw Error("Expected linux/amd64 QA image.");

  // The fourth layer is empty. The others have fixed member names. Verify
  // each compressed layer before invoking tar, then read only to stdout.
  // export.mjs verifies every individual file for both extraction methods.
  const contents = {};
  for (const [index, paths] of layers.entries()) {
    const input = checked("blobs", manifest.layers[index], 8 * MiB);
    for (const path of paths) {
      if (!Object.hasOwn(files, path)) throw Error("Unexpected QA image member.");
      contents[path] = execFileSync("tar", ["-xOzf", "-", "--", path.slice(1)], {
        input, maxBuffer: 12 * MiB, timeout: 15000, env: { PATH: process.env.PATH },
      });
    }
  }
  return contents;
}
