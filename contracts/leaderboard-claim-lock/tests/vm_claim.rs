#![cfg(feature="vm-tests")]
use ckb_testtool::{builtin::ALWAYS_SUCCESS,context::Context,ckb_types::{bytes::Bytes,core::{TransactionBuilder,TransactionView},packed::*,prelude::*}};
use ckboost_leaderboard_claim_lock::MAGIC;
const CKB:u64=100_000_000;
fn fixture(token:bool)->(Context,TransactionView){
 let mut context=Context::default();let always=context.deploy_cell(ALWAYS_SUCCESS.clone());
 let path=std::env::var("CKBOOST_LEADERBOARD_CLAIM_ELF").unwrap_or_else(|_|"target/riscv64imac-unknown-none-elf/release/ckboost-leaderboard-claim-lock".into());
 let code=context.deploy_cell(Bytes::from(std::fs::read(path).expect("build the actual claim ELF first")));
 let actor=context.build_script(&always,Bytes::from(vec![1])).unwrap();let mut args=MAGIC.to_vec();args.extend([2;32]);args.extend([3;32]);args.extend(actor.as_slice());let claim=context.build_script(&code,Bytes::from(args)).unwrap();
 let typ=if token{Some(context.build_script(&always,Bytes::from(vec![9])).unwrap())}else{None};let data:Bytes=if token{10u128.to_le_bytes().to_vec().into()}else{Bytes::new()};
 let reward=context.create_cell(CellOutput::new_builder().capacity((400*CKB).pack()).lock(claim).type_(typ.clone().pack()).build(),data.clone());
 let funding=context.create_cell(CellOutput::new_builder().capacity((200*CKB).pack()).lock(actor.clone()).build(),Bytes::new());
 let tx=TransactionBuilder::default().inputs(vec![CellInput::new_builder().previous_output(reward).build(),CellInput::new_builder().previous_output(funding).build()])
  .outputs(vec![CellOutput::new_builder().capacity((400*CKB).pack()).lock(actor.clone()).type_(typ.pack()).build(),CellOutput::new_builder().capacity((199*CKB).pack()).lock(actor).build()]).outputs_data(vec![data.pack(),Bytes::new().pack()]).build();
 let tx=context.complete_tx(tx);(context,tx)
}
#[test]fn claim_native_and_udt(){for token in [false,true]{let(c,tx)=fixture(token);c.verify_tx(&tx,50_000_000).expect("canonical claimant receives complete reward");}}
#[test]fn rejects_another_recipient(){let(c,tx)=fixture(false);let bad=tx.outputs().get(0).unwrap().as_builder().lock(Script::default()).build();let tx=tx.as_advanced_builder().set_outputs(vec![bad,tx.outputs().get(1).unwrap()]).build();assert!(c.verify_tx(&tx,50_000_000).is_err());}
#[test]fn requires_recipient_owned_input(){let(c,tx)=fixture(false);let tx=tx.as_advanced_builder().set_inputs(vec![tx.inputs().get(0).unwrap()]).build();assert!(c.verify_tx(&tx,50_000_000).is_err());}
#[test]fn cannot_spend_reward_on_fees(){let(c,tx)=fixture(false);let actor=tx.outputs().get(0).unwrap().lock();let tx=tx.as_advanced_builder().set_outputs(vec![CellOutput::new_builder().capacity((399*CKB).pack()).lock(actor).build()]).set_outputs_data(vec![Bytes::new().pack()]).build();assert!(c.verify_tx(&tx,50_000_000).is_err());}
#[test]fn rejects_wrong_token_amount(){let(c,tx)=fixture(true);let tx=tx.as_advanced_builder().set_outputs_data(vec![Bytes::from(9u128.to_le_bytes().to_vec()).pack(),Bytes::new().pack()]).build();assert!(c.verify_tx(&tx,50_000_000).is_err());}
