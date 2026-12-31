export const SOCIAL_SITE: string;
export const SOCIAL_PROTOCOL: string;
export const SOCIAL_ENDPOINT: string;
export const SOCIAL_TTL_MS: number;
export type SocialAction = {id:string; actor:string; nonce:string; at:number} & (
  {kind:"like"; liked:boolean} | {kind:"comment"; text:string} |
  {kind:"delete"; commentId:string} | {kind:"block"; target:string; blocked:boolean}
);
export type SocialState = {
  id:string; revision:number; likes:{actor:string;at:number}[];
  comments:{id:string;actor:string;at:number;text:string}[]; blocked:string[];
};
export function socialMessage(action:SocialAction):string;
export function isSocialHash(value:unknown):value is string;
export function isNonce(value:unknown):value is string;
export function fields(value:unknown,keys:string[]):boolean;
export function validSocialText(text:unknown):text is string;
export function validSocialAction(value:unknown):value is SocialAction;
export function validSocialState(value:unknown,expectedId:string):value is SocialState;
