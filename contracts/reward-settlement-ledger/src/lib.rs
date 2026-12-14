#![cfg_attr(not(test), no_std)]
extern crate alloc;
#[cfg(feature = "onchain")]
pub mod onchain;
pub mod policy;
pub mod protocol;
include!(concat!(env!("OUT_DIR"), "/state_pin.rs"));
#[repr(i8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Encoding = 1,
    Bounds = 2,
    Script = 3,
    Amount = 4,
    Transition = 5,
    Scope = 6,
    TypeId = 7,
    CellCount = 8,
    Unauthorized = 9,
    Payout = 10,
    Capacity = 11,
    Anchor = 12,
    Syscall = 13,
}
