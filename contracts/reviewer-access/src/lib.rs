#![no_std]
extern crate alloc;
use alloc::vec::Vec;

pub type Hash = [u8; 32];
/// Versioned records occupy the existing Byte32 vector. Every record is an
/// identity followed by one canonical mode word; legacy lists keep their rules.
/// Only the independent QA protocol opts into interpreting these records.
pub const MARKER: Hash = *b"CKBRVW02\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";
pub const QA_PROTOCOL: Hash = [0x4e,0xac,0xaf,0x9b,0x1a,0x12,0x0d,0x2b,0xfd,0x99,0xf2,0x6f,0xce,0xdf,0xdc,0xfe,0x6e,0xf1,0x16,0x48,0x4e,0x9b,0x47,0x8b,0x0a,0x10,0x4a,0x87,0x23,0x16,0xe0,0x34];
pub const MAX_REVIEWERS: usize = 16;
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reviewer {pub lock: Hash, pub edit: bool, pub accepted: bool}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {Encoding, Bounds, Permission, Downgrade}

/// None means an unchanged legacy staff list, never an empty v2 registry.
pub fn decode(words: &[Hash]) -> Result<Option<Vec<Reviewer>>, Error> {
    if words.first() != Some(&MARKER) {return Ok(None)}
    if (words.len()-1)%2!=0 {return Err(Error::Encoding)}
    if (words.len()-1)/2>MAX_REVIEWERS {return Err(Error::Bounds)}
    let mut rows: Vec<Reviewer>=Vec::new();
    for pair in words[1..].chunks_exact(2) {
        let lock=pair[0];let mode=pair[1];
        if lock==[0;32] || lock==MARKER || !matches!(mode[0],1|2) || mode[1]>1 || mode[2..].iter().any(|n|*n!=0) || rows.last().map_or(false,|r|r.lock>=lock) {return Err(Error::Encoding)}
        rows.push(Reviewer{lock,edit:mode[0]==2,accepted:mode[1]==1});
    }
    Ok(Some(rows))
}
pub fn encode(rows: &[Reviewer]) -> Result<Vec<Hash>, Error> {
    let mut words=Vec::with_capacity(1+rows.len()*2);words.push(MARKER);
    for r in rows {let mut mode=[0;32];mode[0]=if r.edit{2}else{1};mode[1]=u8::from(r.accepted);words.push(r.lock);words.push(mode)}
    decode(&words)?;Ok(words)
}
pub fn can_view(rows: &[Reviewer], actor: &Hash)->bool {rows.iter().any(|r|r.lock==*actor&&r.accepted)}
pub fn can_edit(rows: &[Reviewer], actor: &Hash)->bool {rows.iter().any(|r|r.lock==*actor&&r.accepted&&r.edit)}
/// Managers can revoke, invite or change roles, but cannot accept for anyone.
/// An invitee can change exactly their own pending bit, with no role change.
pub fn transition(before: &[Hash], after: &[Hash], actor: &Hash, manages: bool) -> Result<(),Error> {
    let old=decode(before)?;let next=decode(after)?;
    if old.is_some()&&next.is_none(){return Err(Error::Downgrade)}
    if manages {
        if let Some(next)=next {for r in &next {if r.accepted&&!old.as_ref().map_or(false,|old|old.iter().any(|p|p.lock==r.lock&&p.edit==r.edit&&p.accepted)){return Err(Error::Permission)}}}
        return Ok(())
    }
    let (old,next)=match (old,next){(Some(a),Some(b))=>(a,b),_=>return Err(Error::Permission)};
    if old.len()!=next.len(){return Err(Error::Permission)}
    let mut changes=0;
    for (a,b) in old.iter().zip(&next) {if a!=b {if a.lock!=*actor||a.lock!=b.lock||a.edit!=b.edit||a.accepted||!b.accepted{return Err(Error::Permission)}changes+=1}}
    if changes==1 {Ok(())}else{Err(Error::Permission)}
}

#[cfg(test)]
mod tests {
 use super::*;
 fn row(n:u8,edit:bool,accepted:bool)->Reviewer{Reviewer{lock:[n;32],edit,accepted}}
 #[test] fn canonical_roundtrip_and_legacy(){let r=alloc::vec![row(1,false,false),row(2,true,true)];assert_eq!(decode(&encode(&r).unwrap()).unwrap(),Some(r));assert_eq!(decode(&[[1;32]]).unwrap(),None);assert_eq!(decode(&[MARKER]).unwrap(),Some(Vec::new()));}
 #[test] fn malformed_and_duplicate_fail_closed(){let r=row(1,false,false);assert!(encode(&[r.clone(),r.clone()]).is_err());assert!(encode(&[row(2,true,false),r]).is_err());assert!(decode(&[MARKER,[1;32]]).is_err());let mut w=encode(&[row(1,false,false)]).unwrap();w[2][2]=1;assert!(decode(&w).is_err());w[2]=[0;32];assert!(decode(&w).is_err());assert!(encode(&alloc::vec![row(1,false,false);17]).is_err());}
 #[test] fn only_invitee_accepts_and_permission_changes_need_acceptance(){let a=encode(&[row(1,false,false),row(2,true,true)]).unwrap();let b=encode(&[row(1,false,true),row(2,true,true)]).unwrap();assert!(transition(&a,&b,&[1;32],false).is_ok());assert!(transition(&a,&b,&[9;32],true).is_err());assert!(transition(&a,&b,&[2;32],false).is_err());let edit=encode(&[row(1,true,true),row(2,true,true)]).unwrap();assert!(transition(&b,&edit,&[1;32],false).is_err());assert!(transition(&b,&edit,&[9;32],true).is_err());let pending=encode(&[row(1,true,false),row(2,true,true)]).unwrap();assert!(transition(&b,&pending,&[9;32],true).is_ok());}
 #[test] fn revocation_and_no_downgrade(){let a=encode(&[row(1,true,true)]).unwrap();let empty=encode(&[]).unwrap();assert!(transition(&a,&empty,&[9;32],true).is_ok());assert!(transition(&a,&[],&[9;32],true).is_err());assert!(transition(&[],&a,&[9;32],true).is_err());assert!(!can_edit(&[row(1,true,false)],&[1;32]));assert!(!can_edit(&[row(1,false,true)],&[1;32]));assert!(can_view(&[row(1,false,true)],&[1;32]));}
}
