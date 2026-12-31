//! Opt-in QA V2 transitions. The default V1 policy is unchanged.
use crate::{epoch_ms,Error,Tip,Transition};
use ckboost_admin_registry::registry_policy::RegistryData;
use ckboost_shared::types::TippingMetadata;
use molecule::prelude::*;
pub const REJECT_PREFIX:&[u8]=b"rejected:";
pub const EXPIRY_PREFIX:&str="ckboost:expiration-seconds:";
pub fn rejection_reason(status:&[u8])->Result<Option<&str>,Error>{
 if !status.starts_with(REJECT_PREFIX){return Ok(None);}let reason=core::str::from_utf8(&status[REJECT_PREFIX.len()..]).map_err(|_|Error::InvalidTip)?;if reason.trim().is_empty()||reason.len()>4000{return Err(Error::InvalidTip);}Ok(Some(reason))
}
pub fn expiration_seconds(tip:&Tip,policy:&RegistryData<'_>)->Result<u64,Error>{
 let metadata=TippingMetadata::from_slice(&tip.metadata).map_err(|_|Error::InvalidTip)?;let mut found=None;
 for tag in metadata.contribution_type_tags(){let bytes=tag.raw_data();let text=core::str::from_utf8(&bytes).map_err(|_|Error::InvalidTip)?;if let Some(value)=text.strip_prefix(EXPIRY_PREFIX){if found.is_some()||value.is_empty()||value.len()>10||!value.bytes().all(|b|b.is_ascii_digit()){return Err(Error::InvalidTip);}let duration=value.parse::<u64>().map_err(|_|Error::InvalidTip)?;if duration>31_536_000||policy.expiration_seconds!=0&&(duration==0||duration>policy.expiration_seconds){return Err(Error::InvalidTimestamp);}found=Some(duration);}}
 Ok(found.unwrap_or(policy.expiration_seconds))
}
pub fn special_transition(before:Option<&Tip>,after:&Tip,admins:&[[u8;32]],signed:&[[u8;32]],now:u64)->Result<Option<Transition>,Error>{
 let old=match before{Some(old)=>old,None=>{if rejection_reason(&after.status)?.is_some(){return Err(Error::InvalidTransition);}return Ok(None);}};
 if rejection_reason(&after.status)?.is_some(){
  if old.status!=b"created"||!old.supporters.is_empty()||old.granted_at!=0||after.supporters!=old.supporters||after.granted_at!=0||old.target!=after.target||old.proposer!=after.proposer||old.metadata!=after.metadata||old.rewards_data!=after.rewards_data{return Err(Error::InvalidTransition);}
  let actors:alloc::vec::Vec<_>=admins.iter().filter(|a|signed.contains(a)).copied().collect();if actors.len()!=1{return Err(Error::Unauthorized);}return Ok(Some(Transition{actor:actors[0],granting:false}));
 }
 if rejection_reason(&old.status)?.is_some(){
  if after.proposer!=old.proposer||!old.supporters.is_empty()||old.granted_at!=0||after.status!=b"created"||!after.supporters.is_empty()||after.granted_at!=0||epoch_ms(after.created_at)?!=now||!signed.contains(&old.proposer){return Err(Error::InvalidTransition);}return Ok(Some(Transition{actor:old.proposer,granting:false}));
 }
 Ok(None)
}
