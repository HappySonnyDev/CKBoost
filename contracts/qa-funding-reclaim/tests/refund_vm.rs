//! Script-group tests for the snapshot-bound candidate. No signing takes place.
use ckb_testtool::ckb_script::ScriptError;
use ckb_testtool::{
    ckb_chain_spec::consensus::ConsensusBuilder,
    ckb_script::{ScriptGroupType, TransactionScriptsVerifier, TxVerifyEnv},
    ckb_types::{
        bytes::Bytes,
        core::{
            cell::{CellMetaBuilder, ResolvedTransaction},
            hardfork::{HardForks, CKB2021, CKB2023},
            HeaderBuilder, TransactionBuilder, TransactionView,
        },
        packed::*,
        prelude::*,
    },
    context::Context,
};
use serde_json::Value;
use std::sync::Arc;
use std::sync::OnceLock;

const CYCLES: u64 = 200_000_000;
const CKB: u64 = 100_000_000;
const METHOD: &[u8] = b"CKBoostQA.reclaim_unused.v1";
const CANDIDATE: &[u8] =
    include_bytes!("../target/riscv64imac-unknown-none-elf/release/ckboost-qa-funding-reclaim");
const DEPLOYED: &[u8] =
    include_bytes!("../../../dapp/public/qa/community/v1/ckboostFundingLock.elf");

fn decode(value: &Value) -> Vec<u8> {
    let s = value.as_str().unwrap().strip_prefix("0x").unwrap();
    assert_eq!(s.len() % 2, 0);
    s.as_bytes()
        .chunks_exact(2)
        .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
        .collect()
}
struct Fixtures {
    raw: Value,
    ctx: Context,
}
fn fixtures() -> &'static Fixtures {
    static DATA: OnceLock<Fixtures> = OnceLock::new();
    DATA.get_or_init(|| {
        let raw: Value = serde_json::from_slice(
            &std::fs::read("target/vm.json").expect("fetch snapshots with node tests/fixtures.mjs"),
        )
        .unwrap();
        assert_eq!(
            raw["genesis"],
            "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"
        );
        let mut ctx = Context::default();
        for v in raw["cells"].as_object().unwrap().values() {
            ctx.create_cell_with_out_point(
                OutPoint::from_slice(&decode(&v["outpoint"])).unwrap(),
                CellOutput::from_slice(&decode(&v["output"])).unwrap(),
                decode(&v["data"]).into(),
            );
        }
        let data = Fixtures { raw, ctx };
        let (_, live_code) = data.ctx.get_cell(&data.point(&data.raw["code"])).unwrap();
        assert_eq!(&live_code[..], DEPLOYED, "unexpected Testnet code version");
        data
    })
}
impl Fixtures {
    fn point(&self, key: &Value) -> OutPoint {
        OutPoint::from_slice(&decode(
            &self.raw["cells"][key.as_str().unwrap()]["outpoint"],
        ))
        .unwrap()
    }
    fn code_context(&self, elf: &'static [u8]) -> Context {
        let mut ctx = self.ctx.clone();
        let code = ctx.get_cell(&self.point(&self.raw["code"])).unwrap().0;
        // Only substitute the code data in the VM. The TypeID, lock and
        // historical transaction bodies are unchanged. This is not a deployment.
        for cell in self.raw["cells"].as_object().unwrap().values() {
            let point = OutPoint::from_slice(&decode(&cell["outpoint"])).unwrap();
            let output = ctx.get_cell(&point).unwrap().0;
            if output.type_() == code.type_() {
                let capacity: u64 = output.capacity().unpack();
                let cap = capacity.max((elf.len() as u64 + 256) * CKB);
                ctx.create_cell_with_out_point(
                    point,
                    output.as_builder().capacity(cap.pack()).build(),
                    Bytes::from_static(elf),
                );
            }
        }
        ctx
    }
    fn refund(&self, case: usize, elf: &'static [u8]) -> (Context, TransactionView) {
        let mut ctx = self.code_context(elf);
        let f = &self.raw;
        let row = &f["campaigns"][case];
        let owner = ctx.get_cell(&self.point(&f["code"])).unwrap().0.lock();
        let mut deps = vec![&f["code"], &f["protocol"], &row["campaign"], &row["pool"]];
        if case == 1 {
            deps.push(&f["token"]);
        }
        deps.extend(f["wallet"].as_array().unwrap());
        let mut tx = TransactionBuilder::default();
        for key in deps {
            let kind = u8::from(key == &f["wallet"][0]);
            tx = tx.cell_dep(
                CellDep::new_builder()
                    .out_point(self.point(key))
                    .dep_type(kind.into())
                    .build(),
            );
        }
        for (i, key) in row["inputs"].as_array().unwrap().iter().enumerate() {
            let point = self.point(key);
            let (cell, data) = ctx.get_cell(&point).unwrap();
            let since = row["since"].as_u64().unwrap() | 0x4000_0000_0000_0000;
            let w = if i == 0 { METHOD } else { &[] };
            tx = tx
                .input(
                    CellInput::new_builder()
                        .previous_output(point)
                        .since(since.pack())
                        .build(),
                )
                .output(cell.as_builder().lock(owner.clone()).build())
                .output_data(data.pack())
                .witness(Bytes::from_static(w).pack());
        }
        // Only the fee input is synthetic. It has the real wallet lock,
        // and no valid signature is provided, including in positive tests.
        let point = OutPoint::new_builder().tx_hash([123u8; 32].pack()).build();
        let input = CellOutput::new_builder()
            .lock(owner)
            .capacity((100 * CKB).pack())
            .build();
        ctx.create_cell_with_out_point(point.clone(), input.clone(), Bytes::new());
        let unsigned = WitnessArgs::new_builder()
            .lock(Some(Bytes::from(vec![0u8; 85])).pack())
            .build();
        let tx = tx
            .input(CellInput::new(point, 0))
            .output(
                input
                    .as_builder()
                    .capacity((100 * CKB - 100_000).pack())
                    .build(),
            )
            .output_data(Bytes::new().pack())
            .witness(unsigned.as_bytes().pack())
            .build();
        (ctx, tx)
    }
}
fn resolved(ctx: &Context, tx: &TransactionView) -> ResolvedTransaction {
    let meta = |p: OutPoint| {
        let (o, d) = ctx.get_cell(&p).unwrap();
        CellMetaBuilder::from_cell_output(o, d).out_point(p).build()
    };
    let resolved_inputs = tx
        .inputs()
        .into_iter()
        .map(|i| meta(i.previous_output()))
        .collect();
    let mut resolved_cell_deps = vec![];
    let mut resolved_dep_groups = vec![];
    for d in tx.cell_deps().into_iter() {
        let p = d.out_point();
        if d.dep_type().as_slice() == [1] {
            resolved_dep_groups.push(meta(p.clone()));
            resolved_cell_deps.extend(
                OutPointVec::from_slice(&ctx.get_cell(&p).unwrap().1)
                    .unwrap()
                    .into_iter()
                    .map(meta),
            );
        } else {
            resolved_cell_deps.push(meta(p));
        }
    }
    ResolvedTransaction {
        transaction: tx.clone(),
        resolved_cell_deps,
        resolved_inputs,
        resolved_dep_groups,
    }
}
fn group(
    ctx: &Context,
    tx: &TransactionView,
    kind: ScriptGroupType,
    script: Script,
) -> Result<u64, ScriptError> {
    let consensus = ConsensusBuilder::default()
        .hardfork_switch(HardForks {
            ckb2021: CKB2021::new_dev_default(),
            ckb2023: CKB2023::new_dev_default(),
        })
        .build();
    let tip = HeaderBuilder::default().number(0.pack()).build();
    let verifier = TransactionScriptsVerifier::new(
        Arc::new(resolved(ctx, tx)),
        ctx.clone(),
        Arc::new(consensus),
        Arc::new(TxVerifyEnv::new_submit(&tip)),
    );
    verifier.verify_single(kind, &script.calc_script_hash(), CYCLES)
}
fn input(ctx: &Context, tx: &TransactionView, i: usize) -> CellOutput {
    ctx.get_cell(&tx.inputs().get(i).unwrap().previous_output())
        .unwrap()
        .0
}
fn lock(ctx: &Context, tx: &TransactionView, i: usize) -> Result<u64, ScriptError> {
    group(ctx, tx, ScriptGroupType::Lock, input(ctx, tx, i).lock())
}
fn exit(result: Result<u64, ScriptError>) -> i8 {
    match result {
        Err(ScriptError::ValidationFailure(_, code)) => code,
        other => panic!("expected a script rejection, got {other:?}"),
    }
}

#[test]
fn exact_refunds_require_independent_real_wallet_verification() {
    for case in 0..2 {
        let (ctx, tx) = fixtures().refund(case, CANDIDATE);
        if std::env::var_os("QA_COMPARE_UI").is_some() {
            let ui: Value =
                serde_json::from_slice(&std::fs::read("target/unsigned.json").unwrap()).unwrap();
            assert_eq!(
                tx.data().as_slice(),
                decode(&ui[case]),
                "UI and VM disagree on case {case}"
            );
            println!("case {case}: UI and VM unsigned body byte-identical");
        }
        let funding = lock(&ctx, &tx, 0).unwrap();
        let token = input(&ctx, &tx, 0)
            .type_()
            .to_opt()
            .map(|s| group(&ctx, &tx, ScriptGroupType::Type, s).unwrap());
        assert_eq!(token.is_some(), case == 1);
        let wallet = exit(lock(&ctx, &tx, case + 1));
        assert_ne!(wallet, 0);
        assert!(
            ctx.verify_tx(&tx, CYCLES).is_err(),
            "an unsigned transaction must never verify"
        );
        let (old, tx) = fixtures().refund(case, DEPLOYED);
        assert_eq!(exit(lock(&old, &tx, 0)), 1);
        println!("case {case}: candidate FundingLock {funding}, xUDT {token:?}, unsigned OmniLock rejected {wallet}, deployed lock rejected refund");
    }
}
#[test]
fn deployed_campaign_and_tipping_replay() {
    let f = fixtures();
    assert_eq!(f.raw["history"].as_array().unwrap().len(), 3);
    for row in f.raw["history"].as_array().unwrap() {
        let tx = Transaction::from_slice(&decode(&row["raw"]))
            .unwrap()
            .into_view();
        assert_eq!(tx.hash().as_slice(), decode(&row["txHash"]));
        let index = row["index"].as_u64().unwrap() as usize;
        let bad = tx
            .as_advanced_builder()
            .set_witnesses(vec![Bytes::new().pack(); tx.inputs().len()])
            .build();
        for (label, elf) in [("deployed", DEPLOYED), ("candidate", CANDIDATE)] {
            let ctx = f.code_context(elf);
            let cycles = lock(&ctx, &tx, index).unwrap();
            let protocol = lock(&ctx, &tx, 1 - index).unwrap();
            let campaign_or_tipping = group(
                &ctx,
                &tx,
                ScriptGroupType::Type,
                input(&ctx, &tx, 1 - index).type_().to_opt().unwrap(),
            )
            .unwrap();
            let token = group(
                &ctx,
                &tx,
                ScriptGroupType::Type,
                input(&ctx, &tx, index).type_().to_opt().unwrap(),
            )
            .unwrap();
            assert_eq!(exit(lock(&ctx, &bad, index)), 1);
            println!(
                "{label} {} funding group {cycles}, protocol {protocol}, domain script {campaign_or_tipping}, xUDT {token}. Missing recipe rejected.",
                row["txHash"]
            );
        }
    }
}

fn reject(ctx: &Context, tx: &TransactionView, code: i8) {
    assert_eq!(exit(lock(ctx, tx, 0)), code);
}
fn replacing_output(tx: &TransactionView, i: usize, cell: CellOutput) -> TransactionView {
    let mut outputs: Vec<_> = tx.outputs().into_iter().collect();
    outputs[i] = cell;
    tx.as_advanced_builder().set_outputs(outputs).build()
}
fn replacing_data(tx: &TransactionView, i: usize, bytes: Bytes) -> TransactionView {
    let mut data: Vec<_> = tx.outputs_data().into_iter().collect();
    data[i] = bytes.pack();
    tx.as_advanced_builder().set_outputs_data(data).build()
}
fn replacing_input(tx: &TransactionView, i: usize, cell: CellInput) -> TransactionView {
    let mut inputs: Vec<_> = tx.inputs().into_iter().collect();
    inputs[i] = cell;
    tx.as_advanced_builder().set_inputs(inputs).build()
}
fn replacing_witness(tx: &TransactionView, i: usize, w: Bytes) -> TransactionView {
    let mut witnesses: Vec<_> = tx.witnesses().into_iter().collect();
    witnesses[i] = w.pack();
    tx.as_advanced_builder().set_witnesses(witnesses).build()
}
#[test]
fn no_additional_inputs_outputs_dependencies_or_witnesses() {
    let (ctx, tx) = fixtures().refund(0, CANDIDATE);
    let pool = tx.cell_deps().get(3).unwrap();
    // An attempt to consume the reward pool, without or with the owner, fails.
    let live = CellInput::new(pool.out_point(), 0);
    reject(
        &ctx,
        &tx.as_advanced_builder().input(live.clone()).build(),
        12,
    );
    reject(&ctx, &replacing_input(&tx, 1, live), 18);
    reject(
        &ctx,
        &tx.as_advanced_builder()
            .set_inputs(vec![tx.inputs().get(0).unwrap()])
            .build(),
        12,
    );
    reject(
        &ctx,
        &tx.as_advanced_builder()
            .output(tx.outputs().get(1).unwrap())
            .output_data(Bytes::new().pack())
            .build(),
        12,
    );
    reject(
        &ctx,
        &tx.as_advanced_builder()
            .witness(Bytes::new().pack())
            .build(),
        12,
    );
    reject(
        &ctx,
        &tx.as_advanced_builder()
            .header_dep([1u8; 32].pack())
            .build(),
        12,
    );
    reject(
        &ctx,
        &tx.as_advanced_builder().version(1u32.pack()).build(),
        12,
    );
    reject(&ctx, &tx.as_advanced_builder().cell_dep(pool).build(), 13);
    reject(
        &ctx,
        &replacing_witness(&tx, 0, Bytes::from_static(b"CKBoostQA.reclaim_unused.v2")),
        1,
    );
    let (ctx, tx) = fixtures().refund(1, CANDIDATE);
    reject(
        &ctx,
        &replacing_witness(&tx, 1, Bytes::from_static(&[1])),
        20,
    );
    let mut inputs: Vec<_> = tx.inputs().into_iter().collect();
    inputs.swap(0, 1);
    reject(
        &ctx,
        &tx.as_advanced_builder().set_inputs(inputs.clone()).build(),
        14,
    );
    inputs.remove(0);
    reject(
        &ctx,
        &tx.as_advanced_builder().set_inputs(inputs).build(),
        12,
    );
}
#[test]
fn only_original_live_snapshot_and_precise_deadline() {
    for case in 0..2 {
        let (mut ctx, tx) = fixtures().refund(case, CANDIDATE);
        let row = &fixtures().raw["campaigns"][case];
        let time = row["since"].as_u64().unwrap();
        for i in 0..case + 1 {
            let original = tx.inputs().get(i).unwrap();
            let (cell, data) = ctx.get_cell(&original.previous_output()).unwrap();
            let other = ctx.create_cell(cell, data);
            reject(
                &ctx,
                &replacing_input(
                    &tx,
                    i,
                    original.clone().as_builder().previous_output(other).build(),
                ),
                14,
            );
            for wrong in [
                time,
                0x4000_0000_0000_0000 | (time - 1),
                0xc000_0000_0000_0000 | time,
            ] {
                let altered = original.clone().as_builder().since(wrong.pack()).build();
                reject(&ctx, &replacing_input(&tx, i, altered), 15);
            }
        }
        // Even a byte-identical fresh copy of the state at a different
        // outpoint is rejected. Test changed data at the same outpoint too.
        for i in 1..tx.cell_deps().len() {
            let mut deps: Vec<_> = tx.cell_deps().into_iter().collect();
            let point = deps[i].out_point();
            let (cell, data) = ctx.get_cell(&point).unwrap();
            let other = ctx.create_cell(cell.clone(), data);
            deps[i] = deps[i].clone().as_builder().out_point(other).build();
            reject(
                &ctx,
                &tx.as_advanced_builder().set_cell_deps(deps).build(),
                13,
            );
            if i <= 3 + case {
                let mut changed = ctx.clone();
                changed.create_cell_with_out_point(point.clone(), cell.clone(), Bytes::new());
                reject(&changed, &tx, 13);
                let mut changed = ctx.clone();
                changed.create_cell_with_out_point(
                    point.clone(),
                    cell.as_builder().type_(ScriptOpt::default()).build(),
                    ctx.get_cell(&point).unwrap().1,
                );
                reject(&changed, &tx, 13);
            }
        }
    }
}
#[test]
fn refunds_cannot_redirect_reduce_retype_or_mix() {
    for case in 0..2 {
        let (ctx, tx) = fixtures().refund(case, CANDIDATE);
        let foreign = input(&ctx, &tx, 0).lock();
        for i in 0..case + 1 {
            let original = tx.outputs().get(i).unwrap();
            for cell in [
                original.clone().as_builder().lock(foreign.clone()).build(),
                original
                    .clone()
                    .as_builder()
                    .capacity((154 * CKB - 1).pack())
                    .build(),
                original
                    .as_builder()
                    .type_(Some(foreign.clone()).pack())
                    .build(),
            ] {
                reject(&ctx, &replacing_output(&tx, i, cell), 17);
            }
            reject(
                &ctx,
                &replacing_data(&tx, i, Bytes::from(99u128.to_le_bytes().to_vec())),
                17,
            );
            let mut altered = ctx.clone();
            let p = tx.inputs().get(i).unwrap().previous_output();
            let (cell, _) = ctx.get_cell(&p).unwrap();
            altered.create_cell_with_out_point(
                p.clone(),
                cell.clone(),
                Bytes::from(99u128.to_le_bytes().to_vec()),
            );
            reject(&altered, &tx, 16);
            let different = cell
                .lock()
                .as_builder()
                .args(Bytes::from(vec![0u8; 32]).pack())
                .build();
            altered.create_cell_with_out_point(
                p,
                cell.as_builder().lock(different).build(),
                Bytes::new(),
            );
            reject(&altered, &tx, if i == 0 { 11 } else { 14 });
        }
    }
}
#[test]
fn only_plain_original_fee_wallet_and_exact_fee() {
    for case in 0..2 {
        let (mut ctx, tx) = fixtures().refund(case, CANDIDATE);
        let n = case + 1;
        let foreign = input(&ctx, &tx, 0).lock();
        let change = tx.outputs().get(n).unwrap();
        let payer = input(&ctx, &tx, n);
        for (cell, data) in [
            (
                payer.clone().as_builder().lock(foreign.clone()).build(),
                Bytes::new(),
            ),
            (
                payer
                    .clone()
                    .as_builder()
                    .type_(Some(foreign.clone()).pack())
                    .build(),
                Bytes::new(),
            ),
            (payer.clone(), Bytes::from_static(&[1])),
        ] {
            let other = ctx.create_cell(cell, data);
            reject(&ctx, &replacing_input(&tx, n, CellInput::new(other, 0)), 18);
        }
        let other = ctx.create_cell(
            payer.as_builder().capacity((63 * CKB).pack()).build(),
            Bytes::new(),
        );
        let small = replacing_input(&tx, n, CellInput::new(other, 0));
        reject(
            &ctx,
            &replacing_output(
                &small,
                n,
                change
                    .clone()
                    .as_builder()
                    .capacity((63 * CKB - 100_000).pack())
                    .build(),
            ),
            19,
        );
        reject(&ctx, &replacing_data(&tx, n, Bytes::from_static(&[1])), 18);
        for cell in [
            change.clone().as_builder().lock(foreign.clone()).build(),
            change
                .clone()
                .as_builder()
                .type_(Some(foreign).pack())
                .build(),
        ] {
            reject(&ctx, &replacing_output(&tx, n, cell), 18);
        }
        for fee in [0, 99_999, 100_001] {
            let cell = change
                .clone()
                .as_builder()
                .capacity((100 * CKB - fee).pack())
                .build();
            reject(&ctx, &replacing_output(&tx, n, cell), 19);
        }
        for w in [
            WitnessArgs::default(),
            WitnessArgs::new_builder()
                .lock(Some(Bytes::from(vec![0u8; 84])).pack())
                .build(),
            WitnessArgs::new_builder()
                .lock(Some(Bytes::from(vec![0u8; 85])).pack())
                .output_type(Some(Bytes::new()).pack())
                .build(),
        ] {
            reject(&ctx, &replacing_witness(&tx, n, w.as_bytes()), 20);
        }
    }
}
