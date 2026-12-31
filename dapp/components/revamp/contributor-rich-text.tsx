"use client";

import { createElement, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { descriptionHtml, safeImageData } from "@/lib/revamp/rich-html";
import { safeEvidenceUrl } from "@/lib/revamp/evidence-url";
import styles from "./contributor.module.css";

const tags=new Set(["p","div","span","br","strong","b","em","i","u","s","strike","del","sub","sup","figure","figcaption","h1","h2","h3","h4","h5","h6","ul","ol","li","blockquote","pre","code","hr","a","img","table","thead","tbody","tr","th","td","details","summary"]);
const forbidden=new Set(["script","style","iframe","object","embed","form","input","button","svg","math","template"]);
/** Reconstruct a small HTML vocabulary as React nodes. Untrusted attributes,
 * scripts and arbitrary styles never enter the rendered document. */
export function ContributorRichText({content,imagesAsLinks=false,htmlOnly=false}:{content:string;imagesAsLinks?:boolean;htmlOnly?:boolean}) {
  const [parsed,setParsed]=useState<{source:string;imagesAsLinks:boolean;htmlOnly:boolean;nodes:ReactNode}|null>(null);
  useEffect(()=>{
    // Markdown produces HTML, then the same allowlist rebuilds safe React
    // nodes. Raw legacy HTML stays compatible and never bypasses sanitation.
    const template = document.createElement("template");
    const source = content.slice(0,2_000_000);
    template.innerHTML = htmlOnly ? source : descriptionHtml(source);
    let budget=10_000;
    function walk(node:Node,key:string,depth=0):ReactNode {
      if (depth>100 || --budget<0) return null;
      if (node.nodeType===3) return node.textContent;
      if (node.nodeType!==1) return null;
      const element=node as HTMLElement, tag=element.tagName.toLowerCase();
      if (forbidden.has(tag) || element.hidden || element.namespaceURI !== "http://www.w3.org/1999/xhtml") return null;
      const children=Array.from(node.childNodes).map((child,index)=>walk(child,`${key}:${index}`,depth+1));
      if (!tags.has(tag)) return children;
      const style: CSSProperties = {};
      if (/^(p|div|h[1-6]|blockquote|pre|li|td|th)$/.test(tag)) {
        const align=(tag==="p" && element.getAttribute("align")) || element.style.textAlign;
        if(align==="left"||align==="center"||align==="right"||align==="justify")
          style.textAlign=align;
        const indent = element.style.paddingLeft;
        if (/^\d{1,3}px$/.test(indent)) style.paddingLeft = indent;
      }
      // A pasted URL may be saved before the editor sees a trailing space.
      if (tag==="p" && children.length===1 && typeof children[0]==="string") {
        const label=children[0].trim();
        const href=/^https?:\/\/\S+$/i.test(label) && safeEvidenceUrl(label);
        if (href) return <p key={key} style={style}><a href={href} target="_blank" rel="noopener noreferrer">{label}</a></p>;
      }
      if (tag==="a") {const href=safeEvidenceUrl(element.getAttribute("href") ?? "");return href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{children}</a> : children;}
      if (tag==="img") {
        const raw = element.getAttribute("src") ?? "";
        const src = safeEvidenceUrl(raw) || safeImageData(raw);
        const alt=element.getAttribute("alt") ?? "";
        if (!src) return null;
        if (imagesAsLinks && src.startsWith("data:")) return <img key={key} src={src} alt={alt || "Embedded image"} loading="lazy" />;
        if (imagesAsLinks || (location.hostname === "ckboost-revamp-qa.netlify.app" && !src.startsWith("data:"))) return <a key={key} href={src} target="_blank" rel="noopener noreferrer">{alt || "View image"}</a>;
        return <img key={key} src={src} alt={alt} loading="lazy" />;
      }
      if (tag === "ol") return <ol key={key} reversed={element.hasAttribute("reversed")} start={element.hasAttribute("start") ? (element as HTMLOListElement).start : undefined}>{children}</ol>;
      if (tag === "li" && element.hasAttribute("value")) return <li key={key} style={style} value={(element as HTMLLIElement).value}>{children}</li>;
      return createElement(tag,{key,style},...children);
    }
    setParsed({source:content,imagesAsLinks,htmlOnly,nodes:Array.from(template.content.childNodes).map((node,index)=>walk(node,String(index)))});
  },[content,imagesAsLinks,htmlOnly]);
  return <div className={styles.rich}>{parsed?.source===content && parsed.imagesAsLinks===imagesAsLinks && parsed.htmlOnly===htmlOnly ? parsed.nodes : content.replace(/<!--[\s\S]*?-->/g,"").replace(/<[^>]*>/g,"")}</div>;
}
