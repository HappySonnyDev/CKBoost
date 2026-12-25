import assert from "node:assert/strict";
import test from "node:test";
import { files, image, verify } from "./native.mjs";
import { extractOci } from "./oci.mjs";

// Exact public registry manifest, serialized with Docker's three-space indent.
const manifest = {
  schemaVersion: 2,
  mediaType: "application/vnd.docker.distribution.manifest.v2+json",
  config: {
    mediaType: "application/vnd.docker.container.image.v1+json",
    size: 1599,
    digest: "sha256:b5b8f7986c66a184b39b87b6d986868f20952956cace30fd03993723abe78ae8",
  },
  layers: [
    [3641715, "1f3e46996e2966e4faa5846e56e76e3748b7315e2ded61476c24403d592134f0"],
    [91493, "ddcdadd438b9b1cf17f0f2005cf08a76f55bfceb35a53bf67321a509b718bd4a"],
    [3805860, "c69baf1fc2457b997de52610ed2d574d8f63ae1d58ea897733f6c94b700c31d2"],
    [32, "4f4fb700ef54461cfa02571ae0db9a0dc1e0cdb5577484a6d75e68dc38e8acc1"],
  ].map(([size, hash]) => ({ mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip", size, digest: "sha256:" + hash })),
};
const pinned = Buffer.from(JSON.stringify(manifest, null, 3));

test("a modified manifest cannot redirect the build to another image or layer", () => {
  const changed = Buffer.from(pinned);
  changed[changed.length - 20] ^= 1;
  const reads = [];
  assert.throws(() => extractOci((kind, digest) => {
    reads.push([kind, digest]);
    return changed;
  }), /digest or size mismatch/);
  assert.deepEqual(reads, [["manifests", image.split("@")[1]]]);
});

test("a truncated or substituted config is rejected before any tar extraction", () => {
  for (const size of [0, manifest.config.size]) {
    const reads = [];
    assert.throws(() => extractOci((kind, digest) => {
      reads.push([kind, digest]);
      return kind === "manifests" ? pinned : Buffer.alloc(size);
    }), /digest or size mismatch/);
    assert.deepEqual(reads, [["manifests", image.split("@")[1]], ["blobs", manifest.config.digest]]);
  }
});

// Opt in separately from the CI export to avoid a second public registry pull.
if (process.env.CKBOOST_QA_OCI_TEST === "1") {
  test("the public image yields exactly the reviewed linux/amd64 files", () => {
    const contents = extractOci();
    assert.deepEqual(Object.keys(contents).sort(), Object.keys(files).sort());
    for (const path of Object.keys(files)) verify(path, contents[path]);
  });
}
