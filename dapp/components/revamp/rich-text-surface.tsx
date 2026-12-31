"use client";

import {Editor} from "@tinymce/tinymce-react";
import type {Editor as TinyEditor} from "tinymce";
import {useLayoutEffect, useRef, useState, type ComponentProps} from "react";
import {safeEvidenceUrl} from "@/lib/revamp/evidence-url";
import {cleanEditorHtml, editorHtml, safeImageData} from "@/lib/revamp/rich-html";
import styles from "./description-editor.module.css";

export interface SurfaceProps {
  attributes: ComponentProps<"textarea">;
  value: string;
  onValueChange: (value: string) => void;
  plainText: boolean;
  onReady: (editor: TinyEditor) => void;
  onLink: () => void;
}

const contentStyle = `
  @font-face { font-family: Cabinet; src:url('/assets/fonts/cabinet-grotesk/CabinetGrotesk-Regular.otf'); }
  @font-face { font-family: Cabinet; font-weight:700; src:url('/assets/fonts/cabinet-grotesk/CabinetGrotesk-Bold.otf'); }
  html { overflow-wrap:anywhere; cursor:text; }
  body { margin:0; padding:8px 16px; font:14px/20px Cabinet,sans-serif; color:var(--ckb-text-primary); }
  p, ul, ol, blockquote, pre { margin:0 0 8px; }
  body > :last-child { margin-bottom:0; }
  ul, ol { padding-left:24px; }
  a { color:var(--ckb-text-link); }
  img { max-width:100%; height:auto; }
  img[src="/assets/revamp/format/image.svg"] { width:20px; vertical-align:middle; padding:4px; background:var(--ckb-background-subtle); }
  code, pre { background:var(--ckb-background-subtle); white-space:pre-wrap; }
  table { border-collapse:collapse; }
  td, th { padding:4px; border:1px solid var(--ckb-border-subtle); }
  body[data-mce-placeholder]:not(.mce-visualblocks)::before { position:absolute; color:var(--ckb-text-muted); pointer-events:none; content:attr(data-mce-placeholder); }
`;

function syncFrame(editor: TinyEditor, props: SurfaceProps["attributes"]) {
  const iframe = editor.getContainer().querySelector("iframe");
  if (!iframe) return;
  const label = props["aria-label"] || "Description";
  iframe.title = label;
  iframe.setAttribute("aria-label", label);
  editor.getBody().setAttribute("aria-label",label);
  for (const attr of ["aria-describedby", "aria-invalid", "aria-required"] as const) {
    if (props[attr] != null) iframe.setAttribute(attr, String(props[attr]));
    else iframe.removeAttribute(attr);
  }
}

// Let TinyMCE own selection and undo. Reopen only for a different external
// value, never for a keystroke or an Edit/Preview transition.
export function RichTextSurface(props: SurfaceProps) {
  const [snapshot, setSnapshot] = useState({source:props.value, last:props.value, revision:0});
  if (props.value !== snapshot.last) {
    setSnapshot({source:props.value, last:props.value, revision:snapshot.revision+1});
  }
  return <Frame {...props} key={snapshot.revision} value={snapshot.source} onValueChange={next=>{
    setSnapshot(previous=>({...previous,last:next}));
    props.onValueChange(next);
  }}/>;
}

function Frame({attributes, value, plainText, onValueChange, onLink, onReady}: SurfaceProps) {
  const [html] = useState(()=>typeof document === "undefined" ? "" : editorHtml(value,plainText));
  const [editor,setEditor] = useState<TinyEditor|null>(null);
  const [notice,setNotice] = useState("");
  const [failed,setFailed] = useState(false);
  const baseline = useRef<string|null>(null);
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(()=>{
    if (editor && !editor.removed) syncFrame(editor,attributes);
  },[attributes,editor]);

  useLayoutEffect(()=>{
    const root = host.current;
    if (!editor || !root) return;
    const tokens = () => {
      const css = getComputedStyle(root);
      for (const key of ["text-primary","text-link","text-muted","background-subtle","border-subtle"]) {
        const name = "--ckb-" + key;
        editor.getDoc().documentElement.style.setProperty(name,css.getPropertyValue(name));
      }
    };
    tokens();
    const observer = new MutationObserver(tokens);
    const theme = root.closest("[data-theme]");
    if (theme) observer.observe(theme,{attributes:true,attributeFilter:["data-theme"]});
    const frame = editor.getContainer().querySelector("iframe");
    const observerSize = new ResizeObserver(()=>{
      if (frame) frame.style.height = Math.min(480,Math.max(60,(attributes.rows ?? 4)*20+16,editor.getBody().offsetHeight))+"px";
    });
    observerSize.observe(editor.getBody());
    return ()=>{observer.disconnect();observerSize.disconnect();};
  },[editor,attributes.rows]);

  return <div ref={host} className={styles.frame} style={{minHeight:Math.max(60,(attributes.rows??4)*20+16)}}>
    {failed ? <p role="alert">Could not load the editor. Save your draft and reload this page.</p> :
    <Editor id={attributes.id} tinymceScriptSrc="/tinymce/tinymce.min.js" licenseKey="gpl"
      initialValue={html} disabled={attributes.disabled}
      onScriptsLoadError={()=>setFailed(true)}
      onEditorChange={(next)=>{
        if (baseline.current === null || attributes.disabled) return;
        onValueChange(next === baseline.current ? value : next);
      }}
      init={{
        theme:false, skin:false, content_css:false, toolbar:false, menubar:false,
        plugins:"lists autolink", contextmenu:false, object_resizing:false, resize:false,
        browser_spellcheck:true, placeholder:attributes.placeholder,
        content_style:contentStyle, convert_urls:false, entity_encoding:"raw",
        paste_data_images:false, block_unsupported_drop:true, automatic_uploads:false,
        valid_styles:{"*":"text-align,padding-left"},
        invalid_elements:"script,style,svg,math,iframe,embed,object,form,input,button,link,meta,base,template",
        formats:{strikethrough:{inline:"s"},underline:{inline:"u"}},
        setup(instance) {
          instance.on("PastePreProcess", event=>{event.content = cleanEditorHtml(event.content);});
          // Do not fetch a third party's resources when opening a draft.
          // Preserve the actual URL on serialization, including after Undo.
          instance.on("PreInit",()=>{
            instance.parser.addNodeFilter("img",nodes=>{
              for (const node of nodes) {
                const src = node.attr("src");
                if (!src || !safeEvidenceUrl(src)) continue;
                node.attr("data-mce-src",src);
                node.attr("src","/assets/revamp/format/image.svg");
              }
            });
          });
          // Handle clipboard files explicitly so a temporary blob: URL can
          // never become the saved answer. The hosted event has a 192 KiB cap.
          instance.on("paste", event=>{
            const file=event.clipboardData?.files[0];
            if (!file) return;
            event.preventDefault();
            if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type) || file.size>140*1024) {
              setNotice("Paste a PNG, JPEG, GIF or WebP under 140 KiB, or insert a public image URL.");
              return;
            }
            const reader=new FileReader();
            reader.onload=()=>{
              if (instance.removed || instance.mode.isReadOnly()) return;
              const src=safeImageData(String(reader.result));
              if (src) {
                instance.insertContent('<img alt="Pasted image" src="'+src+'">');
                setNotice("");
              }
            };
            reader.onerror=()=>setNotice("Unable to paste the image. Insert a public image URL instead.");
            reader.readAsDataURL(file);
          },true);
          instance.on("drop", event=>{if (event.dataTransfer?.files.length) event.preventDefault();});
        },
        init_instance_callback(instance) {
          baseline.current = instance.getContent();
          instance.addShortcut("meta+k","Insert link",onLink);
          setEditor(instance);
          onReady(instance);
          if (attributes.autoFocus && document.activeElement===document.body) instance.focus();
        }
      }}/>}
    {notice && <p role="alert">{notice}</p>}
  </div>;
}
