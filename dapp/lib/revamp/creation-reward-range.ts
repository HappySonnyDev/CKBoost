/** A campaign card quotes one approval. Upfront deposits are totals, calculated separately. */
export function creationRewardRange(values: bigint[], format: (value: bigint) => string) {
  if (!values.length) return format(0n);
  let min = values[0], max = values[0];
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === max ? format(min) : `${format(min)}–${format(max)}`;
}
