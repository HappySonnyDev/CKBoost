#![no_std]
#![no_main]

use ckb_std::{ckb_constants::Source, high_level::load_witness};
use ckboost_admin_tipping_policy::onchain;
ckb_std::entry!(program_entry);
ckb_std::default_alloc!(16384, 1258306, 64);

mod reclaim;

fn program_entry() -> i8 {
    if matches!(load_witness(0, Source::Input), Ok(raw) if raw == reclaim::METHOD) {
        return match reclaim::validate() {
            Ok(()) => 0,
            Err(error) => error as i8,
        };
    }

    // Keep both existing dispatch paths intact.
    let result = if onchain::is_tipping_method() {
        onchain::validate_funding()
    } else {
        onchain::validate_campaign_funding()
    };
    match result {
        Ok(()) => 0,
        Err(error) => {
            ckb_std::syscalls::debug(alloc::format!("QA funding rejected: {:?}", error));
            1
        }
    }
}
