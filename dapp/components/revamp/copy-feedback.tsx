"use client";

import {createContext, useContext, useEffect, useId, useRef, useState, type ReactNode} from "react";

type CopyResult = {field:string;value:string;copied:boolean};
const CopyContext = createContext<{result:CopyResult|null;copy:(field:string,value:string)=>Promise<void>}|null>(null);
function useCopyFeedback(){
  const [result,setResult]=useState<CopyResult|null>(null);
  const attempt=useRef(0);
  useEffect(()=>{
    if(!result?.copied)return;
    const timer=setTimeout(()=>setResult(null),1500);
    return ()=>clearTimeout(timer);
  },[result]);
  // Only the most recent field should announce a result, even if writes resolve out of order.
  async function copy(field:string,value:string){
    const id=++attempt.current;
    setResult(null);
    try {
      await navigator.clipboard.writeText(value);
      if(id===attempt.current)setResult({field,value,copied:true});
    } catch {
      if(id===attempt.current)setResult({field,value,copied:false});
    }
  }
  return {result,copy};
}

export function CopyGroup({children}:{children:ReactNode}){
  return <CopyContext.Provider value={useCopyFeedback()}>{children}</CopyContext.Provider>;
}

export function useCopyValue(value:string) {
  const {result,copy} = useCopyFeedback();
  return {copied:result?.value === value ? result.copied : null, copy:()=>copy("",value)};
}

export function useCopyField(value: string) {
  const field = useId();
  const group = useContext(CopyContext);
  if (!group) throw new Error("Copy requires a CopyGroup.");
  const current = group.result?.field === field && group.result.value === value ? group.result : null;
  return {current, copy: () => group.copy(field, value)};
}
