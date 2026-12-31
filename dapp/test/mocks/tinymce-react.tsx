import type {SurfaceProps} from "@/components/revamp/rich-text-surface";

// The form suites use an accessible stand-in for the self-hosted iframe.
// Keep the original value here, including untouched legacy Markdown and HTML.
export function RichTextSurface({attributes, value, onValueChange}: SurfaceProps) {
  return <textarea {...attributes} value={value} onChange={event => onValueChange(event.target.value)} />;
}
