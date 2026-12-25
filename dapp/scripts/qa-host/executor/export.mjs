// Run from the QA build only. All native bytes stay outside the source tree.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { SSRI_IMAGE } from "../../ssri-qa.mjs";
import { config } from "./function.mjs";
import { files, image, verify } from "./native.mjs";
import { extractOci } from "./oci.mjs";

const here = dirname(fileURLToPath(import.meta.url));
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8", timeout: 30000 }).trim();
}

function extractDocker(tmp) {
  const inspect = docker("image", "inspect", image, "--format", "{{.Os}}/{{.Architecture}} {{json .RepoDigests}}");
  if (!inspect.startsWith("linux/amd64 ") || !JSON.parse(inspect.slice(12)).includes(image)) {
    throw Error("An exact local linux/amd64 SSRI image is required.");
  }
  const bin = join(tmp, "bin");
  mkdirSync(bin, { mode: 0o700 });
  const contents = {};
  const container = docker("create", "--pull=never", "--platform=linux/amd64", "--network=none", image);
  if (!/^[a-f0-9]{64}$/.test(container)) throw Error("Expected temporary container ID.");
  try {
    for (const path of Object.keys(files)) {
      const file = join(bin, basename(path));
      docker("cp", container + ":" + path, file);
      contents[path] = readFileSync(file);
    }
  } finally {
    docker("rm", container);
  }
  return contents;
}

function extract(tmp) {
  if (SSRI_IMAGE !== image) throw Error("SSRI image changed. Review required.");
  const contents = process.env.CKBOOST_QA_OCI === "1" ? extractOci() : extractDocker(tmp);
  const archive = {};
  for (const path of Object.keys(files)) {
    const bytes = contents[path];
    verify(path, bytes);
    archive[path] = gzipSync(bytes, { level: 9 }).toString("base64");
  }
  return archive;
}

// Bundle the original validateRequest, without the local server, CLI or
// dynamic connector lookup. Use the same installed copy of CCC as the SDK.
const bridge = {
  name: "ssri-qa-validator",
  setup(builder) {
    builder.onLoad({ filter: /ssri-compat-bridge\.cjs$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      const start = source.indexOf("const LIMIT=");
      const end = source.indexOf("function createBridgeServer");
      if (start < 0 || end <= start) throw Error("Review compatibility bridge changes.");
      const require = createRequire(import.meta.url);
      const sdk = createRequire(require.resolve("@ckb-ccc/connector-react"));
      if (sdk.resolve("@ckb-ccc/core") !== require.resolve("@ckb-ccc/core")) throw Error("Mismatched CCC.");
      const contents = 'const {ccc}=require("@ckb-ccc/core");const {cccA}=require("@ckb-ccc/core/advanced");\n'
        + source.slice(start, end) + "\nmodule.exports={validateRequest};";
      return { contents, loader: "js", resolveDir: dirname(path) };
    });
  },
};

export async function bundleExecutor({ build, functions }) {
  const tmp = mkdtempSync(join(realpathSync("/tmp"), "ckboost-qa-ssri-"));
  const archive = extract(tmp);
  const compiled = await build({
    entryPoints: [join(here, "function.mjs")], write: false, bundle: true,
    platform: "node", target: "node22", format: "iife", globalName: "SSRI",
    minify: true, legalComments: "eof", plugins: [bridge],
  });
  const directory = functions || join(tmp, "functions");
  mkdirSync(directory, { recursive: true });
  const output = join(directory, "qa-ssri.mjs");
  const source = 'import {createRequire as create} from "node:module";const require=create(import.meta.url);\n'
    + "const __QA_BINARIES=" + JSON.stringify(archive) + ";\n"
    + compiled.outputFiles[0].text
    + "\nexport const config = " + JSON.stringify(config) + ";\n"
    + "export default async function (request, context) {return SSRI.default(request, context);}\n";
  writeFileSync(output, source, { flag: "wx", mode: 0o600 });
  return { tmp, output, size: Buffer.byteLength(source), image, files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { build } = createRequire(import.meta.url)(process.env.QA_ESBUILD_MODULE || "esbuild");
  console.log(await bundleExecutor({ build }));
}
