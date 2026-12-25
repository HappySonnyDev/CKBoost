// Keep the description read failed, including for deadline and editing guards.
// The on-chain summary is strictly a display fallback, never the editable body.
export type DescriptionReadError = string | { missingQaDescription: true };

export function descriptionReadError(error: unknown, fallback: string): DescriptionReadError {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" &&
      error instanceof Error && "code" in error && error.code === "QA_LEGACY_DESCRIPTION_MISSING") {
    return { missingQaDescription: true };
  }
  return fallback;
}
