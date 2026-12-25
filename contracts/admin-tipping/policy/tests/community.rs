#![cfg(feature="community-v2")]
use ckboost_admin_registry::registry_policy::RegistryData;
use ckboost_admin_tipping_policy::{validate_transition,Tip,Error};
use ckboost_shared::types::TippingMetadata;
use molecule::prelude::*;
const NOW:u64=1800000000000;
fn policy()->RegistryData<'static>{RegistryData{protocol_hash:[9;32],revision:0,expiration_seconds:86400,thresholds:vec![100],approvers:vec![[3;32]],metadata:b"{}"}}
fn created()->Tip{Tip{target:[4;32],proposer:[2;32],supporters:vec![],metadata:TippingMetadata::default().as_slice().to_vec(),rewards_data:vec![1],created_at:NOW-1000,ckb:101,points:1,udts:vec![],status:b"created".to_vec(),granted_at:0}}
fn validate(before:&Tip,after:&Tip,signed:&[[u8;32]])->Result<ckboost_admin_tipping_policy::Transition,Error>{validate_transition(Some(before),after,&policy(),&[[1;32]],&[[2;32]],signed,NOW)}
#[test]fn admin_rejection_preserves_payload_and_requires_reason(){let before=created();let mut after=before.clone();after.status=b"rejected:Please include a working contribution link".to_vec();assert_eq!(validate(&before,&after,&[[1;32]]).unwrap().actor,[1;32]);assert!(validate(&before,&after,&[[3;32]]).is_err());after.status=b"rejected:  ".to_vec();assert!(validate(&before,&after,&[[1;32]]).is_err());after.status=b"rejected:Reason".to_vec();after.target=[5;32];assert!(validate(&before,&after,&[[1;32]]).is_err());}
#[test]fn rejection_is_not_an_endorsement_or_payout(){let mut before=created();before.status=b"approved".to_vec();before.supporters=vec![[1;32]];let mut after=before.clone();after.status=b"rejected:Reason".to_vec();assert!(validate(&before,&after,&[[1;32]]).is_err());}
#[test]fn only_original_proposer_can_resubmit_and_prior_approvals_are_cleared(){let mut before=created();before.status=b"rejected:Improve the description".to_vec();let mut after=created();after.created_at=NOW;after.target=[5;32];after.rewards_data=vec![9];assert!(!validate(&before,&after,&[[2;32]]).unwrap().granting);assert!(validate(&before,&after,&[[1;32]]).is_err());after.supporters=vec![[1;32]];assert!(validate(&before,&after,&[[2;32]]).is_err());}
