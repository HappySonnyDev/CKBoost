/** Both the trimmed draft and the transaction's saved value must pass the same check. */
export function validOnboardingName(name: unknown): name is string {
  return typeof name === "string" && name.length >= 1 && name.length <= 80 &&
    name === name.trim() && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name);
}
