#![cfg_attr(not(test), no_std)]
extern crate alloc;
pub const MAGIC: &[u8;8]=b"CKBLBCLM";
#[repr(i8)]
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Error {Scope=1,Encoding=2,Unauthorized=3,Inputs=4,Payout=5,Amount=6,Syscall=7}
pub fn recipient(args:&[u8])->Result<&[u8],Error>{
 if args.len()<125||args.len()>1096||&args[..8]!=MAGIC||args[8..40]==[0;32]||args[40..72]==[0;32]{return Err(Error::Scope);}
 let s=&args[72..];let le=|at:usize|u32::from_le_bytes(s[at..at+4].try_into().unwrap()) as usize;
 if le(0)!=s.len()||le(4)!=16||le(8)!=48||le(12)!=49||le(49)!=s.len()-53||![0,1,2,4].contains(&s[48]){return Err(Error::Encoding);}Ok(s)
}
#[cfg(feature="onchain")]
pub mod onchain {
 use super::{recipient,Error};
 use ckb_std::{ckb_constants::Source,ckb_types::{packed::{CellOutput,Script},prelude::*},error::SysError,high_level::{load_cell,load_cell_data,load_script}};
 use alloc::vec::Vec;
 struct Cell{output:CellOutput,data:Vec<u8>}
 fn cells(source:Source)->Result<Vec<Cell>,Error>{let mut out=Vec::new();for i in 0..100{match load_cell(i,source){Ok(output)=>out.push(Cell{output,data:load_cell_data(i,source).map_err(|_|Error::Syscall)?}),Err(SysError::IndexOutOfBound)=>return Ok(out),Err(_)=>return Err(Error::Syscall)}}Err(Error::Inputs)}
 fn capacity(c:&Cell)->u64{c.output.capacity().unpack()}
 pub fn validate()->Result<(),Error>{
  let own=load_script().map_err(|_|Error::Syscall)?;let target=Script::from_slice(recipient(&own.args().raw_data())?).map_err(|_|Error::Encoding)?;
  let inputs=cells(Source::Input)?;let outputs=cells(Source::Output)?;let pools:Vec<_>=inputs.iter().filter(|c|c.output.lock()==own).collect();
  if pools.len()!=1||outputs.is_empty(){return Err(Error::Inputs);}let pool=pools[0];
  let asset=pool.output.type_().to_opt();let amount=if asset.is_some(){if pool.data.len()!=16{return Err(Error::Amount);}let v=u128::from_le_bytes(pool.data.as_slice().try_into().map_err(|_|Error::Amount)?);if v==0{return Err(Error::Amount);}v}else{if !pool.data.is_empty(){return Err(Error::Encoding);}0};
  let mut signer=false;for c in &inputs{if c.output.lock()==own{continue;}if c.output.lock()!=target||c.output.type_().to_opt().is_some()||!c.data.is_empty(){return Err(Error::Inputs);}signer=true;}
  if !signer{return Err(Error::Unauthorized);}
  let mut returned=0u64;let mut paid=0u128;
  for c in &outputs{if c.output.lock()!=target{return Err(Error::Payout);}returned=returned.checked_add(capacity(c)).ok_or(Error::Amount)?;match c.output.type_().to_opt(){None=>if !c.data.is_empty(){return Err(Error::Encoding);},Some(t)=>{if asset.as_ref()!=Some(&t)||c.data.len()!=16{return Err(Error::Payout);}paid=paid.checked_add(u128::from_le_bytes(c.data.as_slice().try_into().map_err(|_|Error::Amount)?)).ok_or(Error::Amount)?;}}}
  if returned<capacity(pool)||paid!=amount{return Err(Error::Payout);}Ok(())
 }
}
