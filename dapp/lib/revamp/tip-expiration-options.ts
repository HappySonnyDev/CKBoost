/** Only show durations accepted by this registry, including nonstandard saved durations. */
export function tipExpirationOptions(max: bigint, ...saved: (string | undefined)[]) {
  const expirationOptions = [
    {value: "259200", label: "3 days"},
    {value: "604800", label: "1 week"},
    {value: "1209600", label: "2 weeks"},
    {value: "2592000", label: "1 month"},
    {value: "5184000", label: "2 months"},
    {value: "15552000", label: "6 months"},
    {value: "0", label: "No expiration"},
  ].filter((o) => max === 0n || (BigInt(o.value) > 0n && BigInt(o.value) <= max));
  for (const duration of [max.toString(), ...saved]) {
    if (!duration || !/^[1-9]\d{0,7}$/.test(duration) || expirationOptions.some(o => o.value === duration)) continue;
    const seconds = BigInt(duration);
    if ((max > 0n && seconds > max) || seconds > 31_536_000n) continue;
    const [unit, name] = seconds % 86400n === 0n ? [86400n, "day"] as const
      : seconds % 3600n === 0n ? [3600n, "hour"] as const : [1n, "second"] as const;
    const count = seconds / unit;
    expirationOptions.push({value: duration, label: count + " " + name + (count === 1n ? "" : "s")});
  }
  return expirationOptions;
}
