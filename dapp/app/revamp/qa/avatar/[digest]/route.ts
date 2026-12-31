import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_PHOTO_BYTES } from "@/lib/profile/avatar";
import { qaNameEnabled } from "@/lib/revamp/qa-profile-name-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ digest: string }> };
const directory = join(process.cwd(), ".qa-local", "onboarding-photos");
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function allowed(request: Request, digest: string) {
  return process.env.NODE_ENV === "development" && process.env.CKBOOST_ISOLATED_QA === "1"
    && request.headers.get("host") === "localhost:9014" && qaNameEnabled("localhost:9014")
    && request.headers.get("sec-fetch-site") === "same-origin" && /^[a-f0-9]{64}$/.test(digest);
}

export async function GET(request: Request, {params}: Context) {
  const {digest} = await params;
  if (!allowed(request, digest)) return new Response(null, {status: 404});
  const data = await readFile(join(directory, digest)).catch(() => null);
  if (!data || sha256(data) !== digest) return new Response(null, {status: 404});
  return new Response(new Uint8Array(data), {headers: {
    "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, max-age=86400, immutable",
  }});
}

// Only the re-encoded crop is published to this loopback QA instance. No
// original files, third-party uploads, filesystem names or keys in a profile.
export async function PUT(request: Request, {params}: Context) {
  const {digest} = await params;
  if (!allowed(request, digest) || request.headers.get("origin") !== "http://localhost:9014")
    return new Response(null, {status: 404});
  const size = Number(request.headers.get("content-length"));
  if (request.headers.get("content-type") !== "image/jpeg" ||
      !Number.isInteger(size) || size < 12 || size > MAX_PHOTO_BYTES)
    return new Response(null, {status: 400});
  const data = Buffer.from(await request.arrayBuffer());
  if (size !== data.length || data.readUInt16BE() !== 0xffd8 || data.readUInt16BE(size - 2) !== 0xffd9 ||
      sha256(data) !== digest) return new Response(null, {status: 400});
  await mkdir(directory, {recursive: true, mode: 0o700});
  const path = join(directory, digest);
  try {
    await writeFile(path, data, {flag: "wx", mode: 0o600});
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || sha256(await readFile(path)) !== digest)
      return new Response(null, {status: 503});
  }
  return new Response(null, {status: 204});
}
