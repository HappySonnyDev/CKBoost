"use client";
import {useQuery} from '@tanstack/react-query';
import {useNostr,DEFAULT_NOSTR_RELAYS} from '@/lib/providers/nostr-provider';
import {fetchNeventWithCache} from '@/lib/nostr/browser-fetch';
import {decodeTippingContent} from './tipping-content';
export function useTippingDescription(reference:string|undefined){
 const {nostr}=useNostr();
 return useQuery({queryKey:['tipping-contribution-content',reference],enabled:reference!==undefined,retry:false,staleTime:300_000,refetchOnWindowFocus:false,queryFn:async()=>{
  let text=reference!;for(let i=0;i<3;i++){if(!text.startsWith('nevent1'))return decodeTippingContent(text);text=(await fetchNeventWithCache({nostr,neventId:text,configuredRelays:DEFAULT_NOSTR_RELAYS})).event.content;}throw new Error('The contribution description has too many nested references.');
 }});
}
