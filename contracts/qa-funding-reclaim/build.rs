fn main() {
    println!("cargo:rustc-check-cfg=cfg(feature, values(\"native-simulator\"))");
    println!("cargo:rerun-if-env-changed=CKBOOST_ADMIN_REGISTRY_TYPE_HASH");
    if std::env::var_os("CARGO_FEATURE_ONCHAIN").is_some() {
        assert_eq!(
            std::env::var("CKBOOST_ADMIN_REGISTRY_TYPE_HASH").as_deref(),
            Ok("0x97e23b14d33e0445c1eac09f1948e2c3652547bfbb7fb7db56978f48baff9690"),
            "The isolated Testnet registry pin is required. Run ./build.sh."
        );
    }
}
