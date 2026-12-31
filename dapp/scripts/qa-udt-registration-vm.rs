//! Actual deployed ProtocolType5376 + ProtocolLocke91 VM execution. Only wallet
//! locks and the in-memory Admin hash are synthetic ALWAYS_SUCCESS fixtures.
//! No real wallet signature, chain state, product file or generated code changes.
use ckb_testtool::{builtin::ALWAYS_SUCCESS,ckb_hash::blake2b_256,ckb_types::{bytes::Bytes,core::{TransactionBuilder,TransactionView},packed::*,prelude::*},context::Context};
use serde_json::Value;
const CKB:u64=100_000_000;
fn hex(s:&str)->Vec<u8>{let s=s.strip_prefix("0x").unwrap_or(s);(0..s.len()).step_by(2).map(|i|u8::from_str_radix(&s[i..i+2],16).unwrap()).collect()}
fn table(p:Vec<Vec<u8>>)->Vec<u8>{let mut n=4*(p.len()+1);let size=n+p.iter().map(Vec::len).sum::<usize>();let mut b=(size as u32).to_le_bytes().to_vec();for x in &p{b.extend((n as u32).to_le_bytes());n+=x.len();}for x in p{b.extend(x);}b}
fn fields(b:&[u8])->Vec<Vec<u8>>{let first=u32::from_le_bytes(b[4..8].try_into().unwrap())as usize;let count=first/4-1;let mut o=(0..count).map(|i|u32::from_le_bytes(b[4+4*i..8+4*i].try_into().unwrap())as usize).collect::<Vec<_>>();o.push(b.len());(0..count).map(|i|b[o[i]..o[i+1]].to_vec()).collect()}
fn bytevec(b:&[u8])->Vec<u8>{let mut r=(b.len()as u32).to_le_bytes().to_vec();r.extend(b);r}
fn connection(id:&[u8],proto:&[u8])->Bytes{table(vec![id.to_vec(),proto.to_vec()]).into()}
fn script(j:&Value)->Script{let get=|a:&str,b:&str|j.get(a).or_else(||j.get(b)).unwrap().as_str().unwrap();Script::new_builder().code_hash(Byte32::from_slice(&hex(get("codeHash","code_hash"))).unwrap()).hash_type(1u8.into()).args(hex(get("args","args")).pack()).build()}
fn output(lock:&Script,typ:Option<&Script>,cap:u64)->CellOutput{CellOutput::new_builder().lock(lock.clone()).type_(typ.cloned().pack()).capacity(cap.pack()).build()}
fn dep(p:OutPoint)->CellDep{CellDep::new_builder().out_point(p).build()}
fn witness(method:&str,index:u32,extra:bool)->Bytes{let arg=table(vec![vec![2],bytevec(&index.to_le_bytes())]);let mut arguments=vec![arg.clone()];if extra{arguments.push(arg);}let recipe=table(vec![bytevec(method.as_bytes()),table(arguments),vec![],vec![]]);WitnessArgs::new_builder().output_type(Some(Bytes::from(recipe)).pack()).build().as_bytes()}
fn occupied(lock:&Script,typ:&Script,data:&[u8])->u64{(8+33+lock.args().raw_data().len()+33+typ.args().raw_data().len()+data.len())as u64*CKB}
struct Setup{ctx:Context,admin:Script,other:Script,proto_type:Script,proto_lock:Script,before:Bytes,after:Bytes,proto_point:OutPoint,deps:Vec<CellDep>}
impl Setup{
 fn new()->Self{
  let dir=std::path::PathBuf::from(std::env::var("CKBOOST_QA_UDT_PROTOCOL_VM_DIR").unwrap());let j:Value=serde_json::from_slice(&std::fs::read(dir.join("public-fixture.json")).unwrap()).unwrap();
  let mut ctx=Context::default();let always=ctx.deploy_cell(ALWAYS_SUCCESS.clone());let admin=ctx.build_script(&always,Bytes::from(vec![1])).unwrap();let other=ctx.build_script(&always,Bytes::from(vec![2])).unwrap();let mut deps=vec![dep(always)];
  for name in ["protocolType","protocolLock","xudt"]{let pin=&j["codes"][name];let b=std::fs::read(pin["file"].as_str().unwrap()).unwrap();assert_eq!(b.len(),pin["byteLength"].as_u64().unwrap()as usize);assert_eq!(blake2b_256(&b).to_vec(),hex(pin["dataHash"].as_str().unwrap()));let typ=script(&pin["typeScript"]);assert_eq!(typ.calc_script_hash().as_slice(),hex(pin["typeHash"].as_str().unwrap()));deps.push(dep(ctx.create_cell(output(&admin,Some(&typ),1_000_000*CKB),b.into())));}
  let proto_type=script(&j["protocol"]["cellOutput"]["type"]);assert_eq!(proto_type.calc_script_hash().as_slice(),hex("4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"));
  let code=Byte32::from_slice(&hex(j["codes"]["protocolLock"]["typeHash"].as_str().unwrap())).unwrap();let proto_lock=Script::new_builder().code_hash(code).hash_type(1u8.into()).args(connection(admin.calc_script_hash().as_slice(),proto_type.calc_script_hash().as_slice()).pack()).build();
  let original=hex(j["protocol"]["outputData"].as_str().unwrap());assert_eq!(original.len(),723);let mut p=fields(&original);let mut cfg=fields(&p[5]);assert_eq!(cfg[4],{let mut v=1u32.to_le_bytes().to_vec();v.extend(hex(j["achievementTypeHash"].as_str().unwrap()));v});
  // Substitute only the wallet role hash for this unsigned VM fixture.
  let mut admins=1u32.to_le_bytes().to_vec();admins.extend(admin.calc_script_hash().as_slice());cfg[0]=admins;p[5]=table(cfg);let before:Bytes=table(p.clone()).into();
  let mut cfg=fields(&p[5]);let mut codes=fields(&cfg[1]);assert_eq!(codes[8],table(vec![]));let token=script(&j["xudtScript"]);assert_eq!(token.as_slice().len(),85);assert_eq!(token.calc_script_hash().as_slice(),hex("b904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e"));codes[8]=table(vec![token.as_slice().to_vec()]);cfg[1]=table(codes);p[5]=table(cfg);let old_time=u64::from_le_bytes(p[4].as_slice().try_into().unwrap());p[4]=(old_time+1).to_le_bytes().to_vec();let after:Bytes=table(p).into();assert_eq!(after.len(),812);assert_eq!(occupied(&proto_lock,&proto_type,&after),994*CKB);
  let old_fields=fields(&before);let new_fields=fields(&after);for i in [0,1,2,3]{assert_eq!(old_fields[i],new_fields[i]);}let old_cfg=fields(&old_fields[5]);let new_cfg=fields(&new_fields[5]);for i in [0,2,3,4]{assert_eq!(old_cfg[i],new_cfg[i]);}let old_codes=fields(&old_cfg[1]);let new_codes=fields(&new_cfg[1]);for i in 0..old_codes.len(){if i!=8{assert_eq!(old_codes[i],new_codes[i]);}}
  let proto_point=ctx.create_cell(output(&proto_lock,Some(&proto_type),922*CKB),before.clone());Self{ctx,admin,other,proto_type,proto_lock,before,after,proto_point,deps}
 }
 fn register(&mut self,admin:bool,foreign:bool,method:&str,index:u32,extra:bool)->TransactionView{
  let wallet=if admin{self.admin.clone()}else{self.other.clone()};let fund=self.ctx.create_cell(output(&wallet,None,2000*CKB),Bytes::new());
  let protocol=if foreign{let lock=self.proto_lock.clone().as_builder().args(connection(self.admin.calc_script_hash().as_slice(),&[0x99;32]).pack()).build();self.ctx.create_cell(output(&lock,Some(&self.proto_type),922*CKB),self.before.clone())}else{self.proto_point.clone()};
  let tx=TransactionBuilder::default().inputs([CellInput::new_builder().previous_output(protocol).build(),CellInput::new_builder().previous_output(fund).build()]).outputs([output(&self.proto_lock,Some(&self.proto_type),994*CKB),output(&wallet,None,1928*CKB-1000)]).outputs_data([self.after.clone().pack(),Bytes::new().pack()]).cell_deps(self.deps.clone()).witnesses([witness(method,index,extra).pack(),Bytes::new().pack()]).build();self.ctx.complete_tx(tx)
 }
 fn verify(&self,tx:&TransactionView)->Result<u64,String>{self.ctx.verify_tx(tx,100_000_000).map_err(|e|format!("{e:?}"))}
}
#[test]fn actual_admin_append_full_xudt_preserves_achievement_and_all_other_settings(){let mut s=Setup::new();let tx=s.register(true,false,"CKBoostProtocol.update_protocol",0,false);let cycles=s.verify(&tx).unwrap();println!("PASS exactXudt=b904 tokenScriptBytes=85 beforeData=723 afterData=812 beforeCapacityCKB=922 minimumCapacityCKB=994 additionalCKB=72 cycles={cycles}");}
#[test]fn non_admin_is_rejected(){let mut s=Setup::new();let tx=s.register(false,false,"CKBoostProtocol.update_protocol",0,false);println!("nonAdmin rejected={}",s.verify(&tx).unwrap_err());}
#[test]fn foreign_protocol_lock_scope_is_rejected(){let mut s=Setup::new();let tx=s.register(true,true,"CKBoostProtocol.update_protocol",0,false);println!("foreignScope rejected={}",s.verify(&tx).unwrap_err());}
#[test]fn achievement_recipe_cannot_register_token(){let mut s=Setup::new();let tx=s.register(true,false,"CKBoostAchievement.update_achievement",0,false);println!("wrongRecipe rejected={}",s.verify(&tx).unwrap_err());}
// The existing deployed ProtocolType checks argument count, but does not bind
// this reference to the Protocol output. Keep this honest known limitation:
// the client must enforce exact output-zero recipe/body before either signing
// or submitting, as the new QA operator does.
#[test]fn original_contract_output_reference_gap_is_documented(){let mut s=Setup::new();let tx=s.register(true,false,"CKBoostProtocol.update_protocol",1,false);println!("KNOWN_LIMITATION wrongReference=1 accepted cycles={}; client must pin exact ref0/body",s.verify(&tx).unwrap());}
#[test]fn extra_recipe_argument_is_rejected(){let mut s=Setup::new();let tx=s.register(true,false,"CKBoostProtocol.update_protocol",0,true);println!("extraArgument rejected={}",s.verify(&tx).unwrap_err());}

#[test]fn unaccepted_mint_dependency_reproduces_live_error_66(){let mut s=Setup::new();let tx=s.register(true,false,"CKBoostProtocol.update_protocol",0,false);let j:Value=serde_json::from_slice(&std::fs::read(std::path::Path::new(&std::env::var("CKBOOST_QA_UDT_PROTOCOL_VM_DIR").unwrap()).join("public-fixture.json")).unwrap()).unwrap();let typ=script(&j["xudtScript"]);let token=s.ctx.create_cell(output(&s.admin,Some(&typ),144*CKB),Bytes::from(1000u128.to_le_bytes().to_vec()));let bad=tx.as_advanced_builder().cell_dep(dep(token)).build();let error=s.verify(&bad).unwrap_err();assert!(error.contains("ValidationFailure")&&error.contains("error code 66"),"unexpected failure: {error}");println!("REPRODUCED mint-cell dependency causes {error}");}
