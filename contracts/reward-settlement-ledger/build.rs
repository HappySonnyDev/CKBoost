use std::{env, fs, path::PathBuf};
fn main() {
    println!("cargo:rerun-if-env-changed=CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID");
    let pin = env::var("CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID").ok();
    let value = match pin {
        Some(value) => {
            let raw = value.strip_prefix("0x").unwrap_or(&value);
            assert!(
                raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit()),
                "expected TypeID must be exactly 32 hex bytes"
            );
            let bytes: Vec<u8> = (0..64)
                .step_by(2)
                .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).unwrap())
                .collect();
            assert!(
                bytes.iter().any(|b| *b != 0),
                "expected TypeID must not be zero"
            );
            format!("Some({bytes:?})")
        }
        None => {
            assert!(env::var_os("CARGO_FEATURE_ONCHAIN").is_none(), "onchain builds require explicit CKBOOST_REWARD_LEDGER_EXPECTED_TYPE_ID; no deployable default exists");
            "None".into()
        }
    };
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("state_pin.rs"),
        format!("pub const EXPECTED_TYPE_ID: Option<[u8; 32]> = {value};\n"),
    )
    .unwrap();
}
