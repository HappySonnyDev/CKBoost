#![no_std]
#![no_main]
ckb_std::entry!(entry);
ckb_std::default_alloc!(16384, 1048576, 64);
fn entry() -> i8 {
    match ckboost_reward_workflow::onchain::validate() {
        Ok(()) => 0,
        Err(error) => error as i8,
    }
}
