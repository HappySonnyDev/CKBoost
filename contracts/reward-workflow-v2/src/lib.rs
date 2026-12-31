#![cfg_attr(not(test), no_std)]
extern crate alloc;
pub mod codec;
#[cfg(feature = "onchain")]
pub mod onchain;
pub mod policy;
pub mod scope;
pub type Hash = [u8; 32];
/// This executable cannot operate on the shared online Protocol or Mainnet.
pub const QA_PROTOCOL: Hash = [
    0x4e, 0xac, 0xaf, 0x9b, 0x1a, 0x12, 0x0d, 0x2b, 0xfd, 0x99, 0xf2, 0x6f, 0xce, 0xdf, 0xdc, 0xfe,
    0x6e, 0xf1, 0x16, 0x48, 0x4e, 0x9b, 0x47, 0x8b, 0x0a, 0x10, 0x4a, 0x87, 0x23, 0x16, 0xe0, 0x34,
];
#[repr(i8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Encoding = 1,
    Bounds = 2,
    Scope = 3,
    Permission = 4,
    Transition = 5,
    Amount = 6,
    Capacity = 7,
    CellCount = 8,
    TypeId = 9,
    Asset = 10,
    Recipient = 11,
    Syscall = 12,
}
pub fn hash(bytes: &[u8]) -> Hash {
    let mut out = [0; 32];
    let mut h = blake2b_ref::Blake2bBuilder::new(32)
        .personal(b"ckb-default-hash")
        .build();
    h.update(bytes);
    h.finalize(&mut out);
    out
}
