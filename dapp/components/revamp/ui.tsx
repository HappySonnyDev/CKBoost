"use client";

import { forwardRef, useEffect, useId, useState, type CSSProperties, type ComponentProps, type ElementType } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as Tooltip from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";
import { useRevampTheme } from "./theme";
import { typography, type TagTone, type TypographyVariant } from "./tokens";
import styles from "./revamp.module.css";

type RevampButtonProps = Omit<ButtonProps, "variant" | "size" | "asChild"> & {
  variant?: "primary" | "secondary";
  intent?: "standard" | "danger";
  size?: "small" | "default" | "large" | "icon";
  danger?: boolean;
} & ({asChild: true; loading?: never} | {asChild?: false; loading?: boolean});

export const RevampButton = forwardRef<HTMLButtonElement, RevampButtonProps>(function RevampButton(
  { variant = "primary", danger = false, intent = danger ? "danger" : "standard", size = "default", className, type = "button", loading = false, disabled, children, ...props }, ref,
) {
  return <Button ref={ref} type={type} className={cn(styles.button, className)} data-variant={variant} data-intent={intent} data-danger={intent==="danger" || undefined} data-size={size} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
    {loading ? <><span aria-hidden="true" className={styles.spinner} />{children}</> : children}
  </Button>;
});

export function WalletPrompt({className, onConnect}: {className:string; onConnect?:()=>void}) {
  return <section className={className} data-wallet-prompt="">
    <h2>Connect your wallet</h2>
    {onConnect && <RevampButton onClick={onConnect}>Connect wallet</RevampButton>}
  </section>;
}

export function ClearFiltersButton({onClick}: {onClick: () => void}) {
  return <button type="button" className={styles.clearFilters} onClick={onClick}>Clear filters</button>;
}

/** Keep incomplete forms keyboard reachable. The form handles validation on submit. */
export function RequiredFieldsSubmit({ incomplete, pinned, align = "end", ...props }: {
  incomplete: boolean;
  pinned?: boolean;
  align?: "start" | "end";
} & Pick<RevampButtonProps, "children" | "className" | "disabled" | "loading" | "aria-disabled">) {
  const hintId = useId();
  const [dismissed, setDismissed] = useState(false);
  const reset = () => setDismissed(false);
  return <span className={styles.hintAnchor} onMouseEnter={reset} onFocus={reset} onClick={reset}
    onKeyDown={event => {
      if (event.key === "Escape" && incomplete && !dismissed) {
        event.stopPropagation();
        setDismissed(true);
      }
    }}>
    <RevampButton {...props} type="submit" aria-describedby={incomplete ? hintId : undefined} />
    {incomplete && <span id={hintId} role="tooltip" className={styles.requiredHint}
      data-align={align} data-pinned={pinned || undefined} hidden={dismissed}>Complete all required fields.</span>}
  </span>;
}

export const RevampInput = forwardRef<HTMLInputElement, ComponentProps<typeof Input> & {fieldSize?: "small" | "default" | "large"}>(function RevampInput({ className, fieldSize = "default", ...props }, ref) {
  return <Input ref={ref} className={cn(styles.input, className)} data-size={fieldSize} {...props} />;
});

export const RevampTextarea = forwardRef<HTMLTextAreaElement, ComponentProps<typeof Textarea> & {fieldSize?: "small" | "default" | "large"}>(function RevampTextarea({ className, fieldSize = "default", ...props }, ref) {
  return <Textarea ref={ref} className={cn(styles.input, styles.textarea, className)} data-size={fieldSize} {...props} />;
});

export function RevampTag({ tone = "neutral", pill = false, style, className, ...props }: ComponentProps<typeof Badge> & { tone?: TagTone; pill?: boolean }) {
  return <Badge className={cn(styles.tag, className)} data-pill={pill} style={{
    "--tag-surface": `var(--ckb-tag-${tone}-surface)`,
    "--tag-text": `var(--ckb-tag-${tone}-text)`, ...style,
  } as CSSProperties} {...props} />;
}

export function RevampText({ variant = "body1", as: Component = "p", className, style, ...props }: ComponentProps<"p"> & { variant?: TypographyVariant; as?: ElementType }) {
  const [fontSize, lineHeight, fontWeight] = typography[variant];
  return <Component className={cn(styles.text, variant === "code" && styles.mono, variant === "pixelH2" && styles.pixelHeading, className)} style={{ fontSize, lineHeight: `${lineHeight}px`, fontWeight, ...style }} {...props} />;
}

export type RevampIconName = "sun" | "moon" | "search" | "filter" | "caret-down";
export function RevampIcon({ name, className }: { name: RevampIconName; className?: string }) {
  return <span aria-hidden="true" data-icon={name} className={cn(styles.icon, className)} style={{ "--icon": `url('/assets/revamp/${name}.svg')` } as CSSProperties} />;
}

export const RevampSwitch = forwardRef<React.ElementRef<typeof Switch>, ComponentProps<typeof Switch>>(function RevampSwitch({className, ...props}, ref) {
  return <Switch ref={ref} className={cn(styles.switch, className)} {...props} />;
});

/** Portals stay inside the themed scope, including when the old site is Light. */
export function RevampSelect({ label, options, placeholder, triggerClassName, contentClassName, placement, leadingIcon, displayValue, active, value, defaultValue, onValueChange, ...props }: ComponentProps<typeof SelectPrimitive.Root> & {
  label: string;
  placeholder?: string;
  triggerClassName?: string;
  contentClassName?: string;
  placement?: Pick<ComponentProps<typeof SelectPrimitive.Content>, "align" | "alignOffset" | "sideOffset" | "collisionPadding">;
  leadingIcon?: RevampIconName;
  displayValue?: string;
  active?: boolean;
  options: readonly {value: string; label: string; disabled?: boolean; description?: string}[];
}) {
  const { portalContainer } = useRevampTheme();
  const [internalValue, setInternalValue] = useState(defaultValue ?? "");
  const selectedValue = value ?? internalValue;
  const selectedLabel = displayValue ?? options.find(option => option.value === selectedValue)?.label ?? placeholder ?? "Select an option";
  return <SelectPrimitive.Root {...props} value={selectedValue} onValueChange={next => { setInternalValue(next); onValueChange?.(next); }}>
    <SelectPrimitive.Trigger className={cn(styles.selectTrigger, triggerClassName)} data-active={active || undefined} aria-label={label}>
      {leadingIcon && <RevampIcon name={leadingIcon} />}
      <SelectPrimitive.Value placeholder={placeholder}><span className={styles.selectValue} title={selectedLabel}>{selectedLabel}</span></SelectPrimitive.Value>
      <SelectPrimitive.Icon asChild><RevampIcon name="caret-down" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
    <SelectPrimitive.Portal container={portalContainer ?? undefined}>
      <SelectPrimitive.Content collisionPadding={{left:16,right:16}} className={cn(styles.selectContent,contentClassName)} position="popper" sideOffset={4} {...placement}>
        <SelectPrimitive.Viewport className={styles.selectViewport}>
          {options.map(option => {
            const item = (
              <SelectPrimitive.Item key={option.value} value={option.value} disabled={option.disabled}
                aria-description={option.description} className={styles.selectItem}>
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                {option.description && <span className={styles.optionInfo} aria-hidden />}
                <SelectPrimitive.ItemIndicator aria-hidden="true" className={styles.selectCheck} />
              </SelectPrimitive.Item>
            );
            if (!option.description) return item;
            return (
              <Tooltip.Provider key={option.value} delayDuration={100} disableHoverableContent>
                <Tooltip.Root>
                  <Tooltip.Trigger asChild>{item}</Tooltip.Trigger>
                  <Tooltip.Portal container={portalContainer ?? undefined}>
                    <Tooltip.Content className={styles.tooltip} side="top" sideOffset={48} collisionPadding={16}>
                      {option.description}
                    </Tooltip.Content>
                  </Tooltip.Portal>
                </Tooltip.Root>
              </Tooltip.Provider>
            );
          })}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  </SelectPrimitive.Root>;
}

export function RevampAlert({ tone, children }: { tone: "success" | "warning" | "error" | "info"; children: React.ReactNode }) {
  return <div className={styles.alert} role={tone === "error" ? "alert" : "status"} style={{
    "--alert-surface": `var(--ckb-status-${tone}-surface)`,
    "--alert-text": `var(--ckb-status-${tone}-text)`,
    "--alert-border": `var(--ckb-status-${tone}-border)`,
  } as CSSProperties}>{children}</div>;
}

export function RevampSnackbar({ tone = "info", message, onClose, duration = 5000, children }: {
  tone?: "success" | "warning" | "error" | "info";
  message?: string | null;
  onClose?: () => void;
  duration?: number;
  children?: React.ReactNode;
}) {
  const active = Boolean(message || children);
  useEffect(() => {
    if (!active || !onClose || duration <= 0) return;
    const timer = window.setTimeout(onClose, duration);
    return () => window.clearTimeout(timer);
  }, [active, message, duration, onClose]);
  if (!active) return null;
  return <div className={styles.snackbar} role={tone === "error" ? "alert" : "status"} style={{
    "--snackbar-surface": `var(--ckb-status-${tone}-surface)`,
    "--snackbar-text": `var(--ckb-status-${tone}-text)`,
    "--snackbar-border": `var(--ckb-status-${tone}-border)`,
  } as CSSProperties}>
    <span aria-hidden="true" className={styles.snackbarIcon} style={{ WebkitMaskImage: `url('/assets/revamp/snackbar-${tone}.svg')`, maskImage: `url('/assets/revamp/snackbar-${tone}.svg')` }} />
    <span className={styles.snackbarMessage}>{children ?? message}</span>
  </div>;
}

export function RevampSkeleton({ lines = 4, label }: { lines?: number; label?: string }) {
  return <div className={styles.skeletonBox} aria-busy="true">
    {label && <span className={styles.srOnly} role="status">{label}</span>}
    <div className={styles.skeletonLines} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <span key={i} className={styles.skeletonLine} />)}
    </div>
  </div>;
}
