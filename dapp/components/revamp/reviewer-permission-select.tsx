"use client";

import * as Select from "@radix-ui/react-select";
import type { CampaignReviewer } from "@/lib/revamp/reviewer-access";
import { useRevampTheme } from "./theme";
import { RevampIcon } from "./ui";
import styles from "./reward-reviewer-invitation.module.css";

const permissions = [
  {value: "view", label: "View", description: "View campaign details, quests, and submissions."},
  {value: "edit", label: "Edit", description: "Extend deadlines, approve submissions, fund rewards, select winners, and conclude this campaign."},
] as const;

type Permission = CampaignReviewer["permission"];
type Props = {
  label: string;
  value: Permission;
  onChange: (permission: Permission) => void;
  disabled?: boolean;
  defaultOpen?: boolean;
};

export function PermissionSelect({label, value, onChange, disabled, defaultOpen}: Props) {
  const {portalContainer} = useRevampTheme();
  return <Select.Root defaultOpen={defaultOpen} disabled={disabled} value={value}
    onValueChange={next => { if (next === "view" || next === "edit") onChange(next); }}>
    <Select.Trigger aria-label={label} className={styles.selectTrigger}>
      <Select.Value/><Select.Icon asChild><RevampIcon name="caret-down"/></Select.Icon>
    </Select.Trigger>
    <Select.Portal container={portalContainer ?? undefined}>
      <Select.Content position="popper" sideOffset={7} align="start" collisionPadding={16} className={styles.options}>
        <Select.Viewport>
          {permissions.map(permission => <Select.Item className={styles.option} key={permission.value}
            value={permission.value} textValue={permission.label}>
            <div>
              <Select.ItemText>{permission.label}</Select.ItemText>
              <p>{permission.description}</p>
            </div>
            <Select.ItemIndicator className={styles.selected} aria-hidden="true"/>
          </Select.Item>)}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
