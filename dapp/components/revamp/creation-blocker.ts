import type { CreationErrors, CreationModel } from "@/lib/revamp/creation-model";

const fields = {
  title: "Campaign title",
  summary: "Campaign summary",
  description: "Full description",
  difficulty: "Campaign difficulty",
  start: "Start time",
  end: "End time",
};

type Target = {
  tab: "quests" | "permission" | "overview";
  key: string;
  message: string;
  label?: string;
};

// Validation uses permanent on-chain quest IDs. The form labels use the current
// position, which may change after a reorder or deletion.
export function creationBlocker(model: CreationModel, errors: CreationErrors, editing: boolean): Target | null {
  const action = editing ? "save changes" : "launch";
  const keys = Object.keys(errors);
  if (!keys.length) return null;
  if (errors.quests) return {tab: "quests", key: "quests", message: "Add at least 1 quest to " + action};
  for (const [index, quest] of model.quests.entries()) {
    const key = keys.find(name => name.startsWith(`quest.${quest.id}.`));
    if (key) {
      const blank = model.quests.length === 1 && !quest.title.trim() && !quest.subtasks.length && !quest.original;
      return {tab: "quests", key, message: blank ? "Add at least 1 quest to " + action :
        `Complete the required fields in Quest #${index + 1} to ${action}.`};
    }
  }
  if (errors.staff) return {tab: "permission", key: "staff", message: errors.staff};
  const field = (Object.keys(fields) as (keyof typeof fields)[]).find(key => errors[key]);
  return {tab: "overview", key: field ?? keys[0], message: errors[field ?? keys[0]], label: field && fields[field]};
}
