// A wallet prompt can outlive the review that opened it. Keep only a completion
// signal in memory so a remounted page can re-read the receipt after it is saved.
const signing = new Map<string, Promise<void>>();

export function pendingWinnerSignature(actorLockHash: string): Promise<void> | undefined {
  return signing.get(actorLockHash.toLowerCase());
}

export async function trackWinnerSignature<T>(actorLockHash: string, sign: () => Promise<T>): Promise<T> {
  const key = actorLockHash.toLowerCase();
  if (signing.has(key)) throw new Error("A winner bonus request is already open for this wallet.");
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  signing.set(key, pending);
  try {
    return await sign();
  } finally {
    signing.delete(key);
    release();
  }
}
