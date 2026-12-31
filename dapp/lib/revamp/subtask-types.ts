export const subtaskTypes = [
  { value: "technical", label: "Technical" },
  { value: "social", label: "Social" },
  { value: "content", label: "Content" },
  { value: "research", label: "Research" },
  { value: "onchain", label: "On-chain" },
] as const;

export function subtaskTypeLabel(value?: string) {
  return subtaskTypes.find(option => option.value === value)?.label;
}
