use ckboost_leaderboard_claim_lock::{recipient,Error,MAGIC};
fn args()->Vec<u8>{let mut s=vec![];for n in [53u32,16,48,49]{s.extend(n.to_le_bytes());}s.extend([1;32]);s.push(1);s.extend(0u32.to_le_bytes());let mut a=MAGIC.to_vec();a.extend([2;32]);a.extend([3;32]);a.extend(s);a}
#[test]fn canonical_recipient(){assert_eq!(recipient(&args()).unwrap().len(),53);}
#[test]fn rejects_noncanonical_identity(){let mut a=args();a[40..72].fill(0);assert_eq!(recipient(&a),Err(Error::Scope));let mut a=args();a[72]=52;assert_eq!(recipient(&a),Err(Error::Encoding));let mut a=args();a[120]=3;assert_eq!(recipient(&a),Err(Error::Encoding));}
