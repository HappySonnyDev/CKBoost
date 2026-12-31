/** Single-color SVGs follow the surrounding control, including hover and disabled states. */
export function ThemeIcon({ name, size, className }: { name: string; size: number; className?: string }) {
  const mask = `url("/assets/revamp/${name}.svg") center / contain no-repeat`;
  return <span aria-hidden="true" data-asset={name} className={className} style={{
    display: "inline-block", flexShrink: 0, verticalAlign: "middle",
    width: size, height: size, backgroundColor: "currentColor",
    WebkitMask: mask, mask,
  }} />;
}
