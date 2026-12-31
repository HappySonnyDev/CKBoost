/** Decode both legacy rich text metadata and new plain/Markdown descriptions.
 * Rendering must still use ContributorRichText's HTML allowlist. */
export function decodeTippingContent(raw:string):string{
 if(raw.length>2_000_000)throw new Error("The contribution description is too large.");
 try{const value:unknown=JSON.parse(raw);if(value&&typeof value==="object"){
  const m=value as Record<string,unknown>;
  for(const key of ["contentHtml","contentText","content"])if(typeof m[key]==="string")return m[key] as string;
 }}catch(error){if(error instanceof Error&&error.message==="The contribution description is too large.")throw error;}
 return raw;
}
