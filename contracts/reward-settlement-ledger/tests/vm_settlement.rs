#![cfg(feature = "vm-tests")]
//! Actual new Ledger ELF and unchanged public fcb4 Points executable. All
//! wallets/Registry fixtures are explicitly synthetic, never live signatures.
use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_crypto::secp::Privkey,
    ckb_hash::{blake2b_256, new_blake2b},
    ckb_types::{
        bytes::Bytes,
        core::{HeaderBuilder, ScriptHashType, TransactionBuilder, TransactionView},
        packed::*,
        prelude::*,
        H256,
    },
    context::Context,
};
use ckboost_reward_settlement_ledger::policy::{self, Hash};
const CKB: u64 = 100_000_000;
const MAX_CYCLES: u64 = 200_000_000;
const TIME: u64 = 1_800_000_000_000;
const PIN: &str = "69dd35db9b4e2305839cef4db8b925b883c7d90fcf8e44f9a3aef098ea847e43";
/// Public CellInput bytes only. A reservation changes the fixture's input
/// identity, not its synthetic balances/wallets, and never reads a live Cell.
fn public_seed_input() -> CellInput {
    if let Ok(value) = std::env::var("CKBOOST_REWARD_LEDGER_SEED_INPUT") {
        let bytes = hex(&value);
        assert_eq!(
            bytes.len(),
            44,
            "public seed must be exact Molecule CellInput"
        );
        let input = CellInput::from_slice(&bytes).expect("canonical public input");
        let since: u64 = input.since().unpack();
        assert_eq!(since, 0, "binding v1 reserves an absolute since-zero input");
        assert_eq!(input.as_slice(), bytes.as_slice());
        input
    } else {
        CellInput::new_builder()
            .previous_output(
                OutPoint::new_builder()
                    .tx_hash([0x77; 32].pack())
                    .index(0u32.pack())
                    .build(),
            )
            .build()
    }
}
fn hex(s: &str) -> Vec<u8> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}
fn table(parts: Vec<Vec<u8>>) -> Vec<u8> {
    let mut n = (parts.len() + 1) * 4;
    let size = n + parts.iter().map(Vec::len).sum::<usize>();
    let mut b = (size as u32).to_le_bytes().to_vec();
    for p in &parts {
        b.extend((n as u32).to_le_bytes());
        n += p.len();
    }
    for p in parts {
        b.extend(p);
    }
    b
}
fn hashes(values: &[Hash]) -> Vec<u8> {
    let mut b = (values.len() as u32).to_le_bytes().to_vec();
    for h in values {
        b.extend(h);
    }
    b
}
fn dynamic(parts: Vec<Vec<u8>>) -> Vec<u8> {
    if parts.is_empty() {
        4u32.to_le_bytes().to_vec()
    } else {
        table(parts)
    }
}
fn protocol(admins: &[Hash], points: Hash, accepted: Vec<Vec<u8>>) -> Vec<u8> {
    let mut codes = vec![vec![0x31; 32]; 8];
    codes[5] = points.to_vec();
    codes.push(dynamic(accepted));
    codes.push(dynamic(vec![]));
    let cfg = table(vec![
        hashes(admins),
        table(codes),
        0u64.to_le_bytes().to_vec(),
        0u128.to_le_bytes().to_vec(),
        hashes(&[]),
    ]);
    table(vec![
        hashes(&[]),
        hashes(&[]),
        table(vec![
            0u32.to_le_bytes().to_vec(),
            0u64.to_le_bytes().to_vec(),
        ]),
        dynamic(vec![]),
        1_700_000_000u64.to_le_bytes().to_vec(),
        cfg,
    ])
}
fn registry_data(proto: Hash) -> Vec<u8> {
    let mut b = b"CKBADMIN".to_vec();
    b.extend(1u32.to_le_bytes());
    b.extend(proto);
    b.extend(4u64.to_le_bytes());
    b.extend(0u64.to_le_bytes());
    b.extend(0u32.to_le_bytes());
    b.extend(0u32.to_le_bytes());
    b.extend(2u32.to_le_bytes());
    b.extend(b"{}");
    b
}
fn hash(s: &Script) -> Hash {
    s.calc_script_hash().unpack()
}
fn script(code: &[u8], args: &[u8]) -> Script {
    Script::new_builder()
        .code_hash(Byte32::from_slice(code).unwrap())
        .hash_type(1u8.into())
        .args(args.pack())
        .build()
}
fn output(lock: &Script, cap: u64, typ: Option<&Script>) -> CellOutput {
    CellOutput::new_builder()
        .capacity(cap.pack())
        .lock(lock.clone())
        .type_(typ.cloned().pack())
        .build()
}
fn dep(point: OutPoint) -> CellDep {
    CellDep::new_builder().out_point(point).build()
}
fn state(proto: Hash, registry: Hash, records: &[Vec<u8>]) -> Vec<u8> {
    let mut b = b"CKBRWDLG".to_vec();
    b.extend(1u32.to_le_bytes());
    b.extend(proto);
    b.extend(registry);
    b.extend((records.len() as u64).to_le_bytes());
    b.extend((records.len() as u32).to_le_bytes());
    for r in records {
        b.extend((r.len() as u32).to_le_bytes());
        b.extend(r);
    }
    b
}
fn record(
    id: &str,
    header: &Byte32,
    kind: u8,
    asset: &Script,
    recipient: &Script,
    amount: u128,
) -> Vec<u8> {
    let mut b = (id.len() as u16).to_le_bytes().to_vec();
    b.extend(id.as_bytes());
    b.extend([1; 32]);
    b.extend([2; 32]);
    b.extend(header.as_slice());
    b.extend(200u64.to_le_bytes());
    b.extend(TIME.to_le_bytes());
    b.extend((TIME - 2000).to_le_bytes());
    b.extend((TIME - 1000).to_le_bytes());
    b.push(kind);
    let asset_bytes = if kind == 0 { &[][..] } else { asset.as_slice() };
    b.extend((asset_bytes.len() as u16).to_le_bytes());
    b.extend(asset_bytes);
    b.extend(amount.to_le_bytes());
    b.extend(amount.to_le_bytes());
    b.extend(0u128.to_le_bytes());
    b.push(1);
    b.push(1);
    b.extend((recipient.as_slice().len() as u16).to_le_bytes());
    b.extend(recipient.as_slice());
    b.extend(amount.to_le_bytes());
    let min = policy::occupied(
        recipient.as_slice(),
        if kind == 0 {
            None
        } else {
            Some(asset.as_slice())
        },
        if kind == 0 { 0 } else { 16 },
    )
    .unwrap();
    let storage = if kind == 0 {
        min.saturating_sub(amount.try_into().unwrap())
    } else {
        min
    };
    b.extend(storage.to_le_bytes());
    b.extend(1u32.to_le_bytes());
    b
}
struct Setup {
    context: Context,
    actor: Script,
    recipient: Script,
    foreign: Script,
    ledger: Script,
    protocol_type: Script,
    protocol_point: OutPoint,
    registry: Script,
    registry_point: OutPoint,
    proto: Hash,
    header: Byte32,
    points: Script,
    udt: Script,
    seed: CellInput,
    deps: Vec<CellDep>,
}
fn setup() -> Setup {
    let mut context = Context::default();
    context.set_capture_debug(true);
    let always = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let actor = context.build_script(&always, Bytes::from(vec![1])).unwrap();
    let recipient = context.build_script(&always, Bytes::from(vec![2])).unwrap();
    let foreign = context.build_script(&always, Bytes::from(vec![3])).unwrap();
    let points_bytes = std::fs::read(
        std::env::var("CKBOOST_UNCHANGED_POINTS_ELF").expect("explicit public pinned Points cache"),
    )
    .unwrap();
    assert_eq!(points_bytes.len(), 138784);
    assert_eq!(
        CellOutput::calc_data_hash(&points_bytes).as_slice(),
        hex("b61c56ff5d0b9d036f0db63d67ec9cf9d8cb62a20d9de1830659b92261bb150b")
    );
    let points_code = script(
        &hex("00000000000000000000000000000000000000000000000000545950455f4944"),
        &hex("c9abd34829d90d4eb1dc28b70e7378df447d26b41d17656362b8fabef226caff"),
    );
    assert_eq!(
        hash(&points_code).to_vec(),
        hex("fcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e")
    );
    let points_dep = context.create_cell(
        output(&actor, 1_000_000 * CKB, Some(&points_code)),
        points_bytes.into(),
    );
    let protocol_type = script(
        &hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa"),
        &hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    let proto = hash(&protocol_type);
    assert_eq!(
        proto.to_vec(),
        hex("4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034")
    );
    let points = script(&hash(&points_code), &proto);
    let udt = script(&hash(&points_code), &[0x55; 32]);
    // The same real UDT ELF's nonmint transfer path is the accepted UDT fixture;
    // it has a different complete script and is not this protocol's Points.
    let protocol_point = context.create_cell(
        output(&actor, 2000 * CKB, Some(&protocol_type)),
        protocol(
            &[hash(&actor)],
            hash(&points_code),
            vec![udt.as_slice().to_vec()],
        )
        .into(),
    );
    let registry = context
        .build_script(&always, Bytes::from(vec![99; 32]))
        .unwrap();
    let registry_point = context.create_cell(
        output(&registry, 2000 * CKB, Some(&registry)),
        registry_data(proto).into(),
    );
    let seed = public_seed_input();
    let seed_point = seed.previous_output();
    context.create_cell_with_out_point(
        seed_point.clone(),
        output(&actor, 20000 * CKB, None),
        Bytes::new(),
    );
    let mut tid = seed.as_slice().to_vec();
    tid.extend(0u64.to_le_bytes());
    let expected_pin = policy::hash(&tid);
    if std::env::var_os("CKBOOST_REWARD_LEDGER_SEED_INPUT").is_none() {
        assert_eq!(expected_pin.to_vec(), hex(PIN));
    }
    let binary = std::fs::read(
        std::env::var("CKBOOST_REWARD_LEDGER_BIN")
            .expect("explicit newly built synthetic-pin candidate"),
    )
    .unwrap();
    // Match the planned production loader: this new executable is referenced
    // through its own TypeID code cell, not by a Data2-only shortcut.
    let candidate_type = script(
        &hex("00000000000000000000000000000000000000000000000000545950455f4944"),
        &[0x88; 32],
    );
    let candidate = context.create_cell(
        output(&actor, 1_000_000 * CKB, Some(&candidate_type)),
        binary.into(),
    );
    let mut args = expected_pin.to_vec();
    args.extend(proto);
    args.extend(hash(&registry));
    let ledger = context
        .build_script_with_hash_type(&candidate, ScriptHashType::Type, Bytes::from(args))
        .unwrap();
    let header_view = HeaderBuilder::default()
        .number(200u64.pack())
        .timestamp(TIME.pack())
        .build();
    let header = header_view.hash();
    context.insert_header(header_view);
    let deps = vec![
        dep(candidate),
        dep(protocol_point.clone()),
        dep(registry_point.clone()),
        dep(points_dep),
    ];
    Setup {
        context,
        actor,
        recipient,
        foreign,
        ledger,
        protocol_type,
        protocol_point,
        registry,
        registry_point,
        proto,
        header,
        points,
        udt,
        seed,
        deps,
    }
}
fn creation(s: &mut Setup) -> TransactionView {
    s.context.complete_tx(
        TransactionBuilder::default()
            .input(s.seed.clone())
            .cell_deps(s.deps.clone())
            .output(output(&s.ledger, 2000 * CKB, Some(&s.ledger)))
            .output_data(state(s.proto, hash(&s.registry), &[]).pack())
            .output(output(&s.actor, 17999 * CKB, None))
            .output_data(Bytes::new().pack())
            .build(),
    )
}
fn settlement(s: &mut Setup, kind: u8, amount: u128) -> TransactionView {
    let asset = if kind == 2 {
        s.udt.clone()
    } else {
        s.points.clone()
    };
    let data = record("period-one", &s.header, kind, &asset, &s.recipient, amount);
    let parsed = state(s.proto, hash(&s.registry), &[data]);
    let decoded = policy::decode(&parsed).unwrap();
    let payout = &decoded.records[0].payouts[0];
    let cap = if kind == 0 {
        amount as u64 + payout.storage_ckb
    } else {
        payout.storage_ckb
    };
    let old = s.context.create_cell(
        output(&s.ledger, 2000 * CKB, Some(&s.ledger)),
        state(s.proto, hash(&s.registry), &[]).into(),
    );
    let mut tx = TransactionBuilder::default()
        .input(CellInput::new_builder().previous_output(old).build())
        .input(s.seed.clone())
        .cell_deps(s.deps.clone())
        .header_dep(s.header.clone())
        .output(output(&s.ledger, 2000 * CKB, Some(&s.ledger)))
        .output_data(parsed.pack())
        .output(output(
            &s.recipient,
            cap,
            if kind == 0 { None } else { Some(&asset) },
        ))
        .output_data(if kind == 0 {
            Bytes::new().pack()
        } else {
            amount.to_le_bytes().to_vec().pack()
        })
        .output(output(&s.actor, 20000 * CKB - cap - CKB, None))
        .output_data(Bytes::new().pack());
    if kind == 2 {
        let token = s.context.create_cell(
            output(&s.actor, 1000 * CKB, Some(&asset)),
            10u128.to_le_bytes().to_vec().into(),
        );
        tx = tx
            .input(CellInput::new_builder().previous_output(token).build())
            .output(output(&s.actor, 1000 * CKB, Some(&asset)))
            .output_data((10u128 - amount).to_le_bytes().to_vec().pack());
    }
    s.context.complete_tx(tx.build())
}
fn pass(s: &Setup, tx: &TransactionView) {
    let cycles = s.context.verify_tx(tx, MAX_CYCLES).unwrap();
    println!("actual Ledger VM passed {cycles} cycles");
}
fn reject(s: &Setup, tx: &TransactionView) {
    assert!(
        s.context.verify_tx(tx, MAX_CYCLES).is_err(),
        "actual ELF must reject"
    );
}
#[test]
fn creation_requires_pinned_first_input_and_empty_state() {
    let mut s = setup();
    let tx = creation(&mut s);
    pass(&s, &tx);
    let mut args = s.ledger.args().raw_data().to_vec();
    args[0] ^= 1;
    let foreign = s.ledger.clone().as_builder().args(args.pack()).build();
    reject(
        &s,
        &tx.as_advanced_builder()
            .set_outputs(vec![
                output(&foreign, 2000 * CKB, Some(&foreign)),
                output(&s.actor, 17999 * CKB, None),
            ])
            .build(),
    );
    let changed = tx
        .inputs()
        .get(0)
        .unwrap()
        .as_builder()
        .since(1u64.pack())
        .build();
    reject(
        &s,
        &tx.as_advanced_builder().set_inputs(vec![changed]).build(),
    );
}
#[test]
fn exact_ckb_and_dust_storage_topup_payments_execute() {
    for amount in [100u128 * CKB as u128, 1] {
        let mut s = setup();
        let tx = settlement(&mut s, 0, amount);
        pass(&s, &tx);
        let mut outputs = tx.outputs().into_iter().collect::<Vec<_>>();
        let c: u64 = outputs[1].capacity().unpack();
        outputs[1] = outputs[1]
            .clone()
            .as_builder()
            .capacity((c + 1).pack())
            .build();
        reject(&s, &tx.as_advanced_builder().set_outputs(outputs).build());
    }
}
#[test]
fn actual_unchanged_fcb4_points_mints_exactly_the_frozen_two_points() {
    let mut s = setup();
    let tx = settlement(&mut s, 1, 2);
    pass(&s, &tx);
    for wrong in [1u128, 3] {
        let mut data = tx.outputs_data().into_iter().collect::<Vec<_>>();
        data[1] = wrong.to_le_bytes().to_vec().pack();
        reject(&s, &tx.as_advanced_builder().set_outputs_data(data).build());
    }
}
#[test]
fn actual_unchanged_udt_transfer_is_exact_and_conserved() {
    let mut s = setup();
    let tx = settlement(&mut s, 2, 2);
    pass(&s, &tx);
    let mut data = tx.outputs_data().into_iter().collect::<Vec<_>>();
    data[3] = 9u128.to_le_bytes().to_vec().pack();
    reject(&s, &tx.as_advanced_builder().set_outputs_data(data).build());
}
#[test]
fn payout_recipient_storage_or_unrelated_outputs_cannot_be_changed() {
    let mut s = setup();
    let tx = settlement(&mut s, 1, 2);
    let mut outputs = tx.outputs().into_iter().collect::<Vec<_>>();
    outputs[1] = outputs[1]
        .clone()
        .as_builder()
        .lock(s.foreign.clone())
        .build();
    reject(&s, &tx.as_advanced_builder().set_outputs(outputs).build());
    let extra = tx
        .as_advanced_builder()
        .output(output(&s.foreign, 100 * CKB, None))
        .output_data(Bytes::new().pack())
        .build();
    reject(&s, &extra);
}
#[test]
fn ledger_cannot_burn_fork_change_lock_or_release_capacity() {
    let mut s = setup();
    let tx = settlement(&mut s, 0, 100 * CKB as u128);
    let outputs = tx.outputs().into_iter().collect::<Vec<_>>();
    let data = tx.outputs_data().into_iter().collect::<Vec<_>>();
    reject(
        &s,
        &tx.as_advanced_builder()
            .set_outputs(outputs[1..].to_vec())
            .set_outputs_data(data[1..].to_vec())
            .build(),
    );
    reject(
        &s,
        &tx.as_advanced_builder()
            .output(outputs[0].clone())
            .output_data(data[0].clone())
            .build(),
    );
    let mut out = outputs.clone();
    out[0] = out[0].clone().as_builder().lock(s.actor.clone()).build();
    reject(&s, &tx.as_advanced_builder().set_outputs(out).build());
    let mut out = outputs;
    out[0] = out[0]
        .clone()
        .as_builder()
        .capacity((1999 * CKB).pack())
        .build();
    reject(&s, &tx.as_advanced_builder().set_outputs(out).build());
}
#[test]
fn revoked_admin_foreign_funder_and_typed_only_funding_do_not_authorize() {
    let mut s = setup();
    let tx = settlement(&mut s, 0, 100 * CKB as u128);
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 2000 * CKB, Some(&s.protocol_type)),
        protocol(
            &[hash(&s.foreign)],
            s.points.code_hash().unpack(),
            vec![s.udt.as_slice().to_vec()],
        )
        .into(),
    );
    reject(&s, &tx);
    let mut s = setup();
    let tx = settlement(&mut s, 0, 100 * CKB as u128);
    let foreign = s
        .context
        .create_cell(output(&s.foreign, 20000 * CKB, None), Bytes::new());
    let mut ins = tx.inputs().into_iter().collect::<Vec<_>>();
    ins[1] = CellInput::new_builder().previous_output(foreign).build();
    let attack = s
        .context
        .complete_tx(tx.as_advanced_builder().set_inputs(ins).build());
    reject(&s, &attack);
    let mut s = setup();
    let tx = settlement(&mut s, 2, 2);
    let token_input = tx.inputs().get(2).unwrap();
    s.context.create_cell_with_out_point(
        token_input.previous_output(),
        output(&s.actor, 20000 * CKB, Some(&s.udt)),
        10u128.to_le_bytes().to_vec().into(),
    );
    let mut outputs = tx.outputs().into_iter().collect::<Vec<_>>();
    let old_change: u64 = outputs[2].capacity().unpack();
    outputs[2] = outputs[2]
        .clone()
        .as_builder()
        .capacity((old_change - 1000 * CKB).pack())
        .build();
    let attack = s.context.complete_tx(
        tx.as_advanced_builder()
            .set_inputs(vec![tx.inputs().get(0).unwrap(), token_input])
            .set_outputs(outputs)
            .build(),
    );
    reject(&s, &attack);
}
#[test]
fn wrong_ambiguous_or_output_only_protocol_and_registry_never_grant_authority() {
    let mut s = setup();
    let tx = settlement(&mut s, 0, 100 * CKB as u128);
    let duplicate = s.context.create_cell(
        output(&s.actor, 2000 * CKB, Some(&s.protocol_type)),
        protocol(
            &[hash(&s.actor)],
            s.points.code_hash().unpack(),
            vec![s.udt.as_slice().to_vec()],
        )
        .into(),
    );
    reject(
        &s,
        &tx.as_advanced_builder().cell_dep(dep(duplicate)).build(),
    );
    let mut no_registry = s.deps.clone();
    no_registry.remove(2);
    reject(
        &s,
        &tx.as_advanced_builder().set_cell_deps(no_registry).build(),
    );
    s.context.create_cell_with_out_point(
        s.registry_point.clone(),
        output(&s.registry, 2000 * CKB, Some(&s.registry)),
        registry_data([9; 32]).into(),
    );
    reject(&s, &tx);
}
#[test]
fn actual_header_hash_height_and_timestamp_bind_the_frozen_anchor() {
    let mut s = setup();
    let tx = settlement(&mut s, 1, 2);
    reject(
        &s,
        &tx.as_advanced_builder().set_header_deps(vec![]).build(),
    );
    let mut bytes = tx.outputs_data().get(0).unwrap().raw_data().to_vec();
    let anchor_height_offset = 88 + 4 + 2 + "period-one".len() + 96;
    bytes[anchor_height_offset] ^= 1;
    let mut data = tx.outputs_data().into_iter().collect::<Vec<_>>();
    data[0] = bytes.pack();
    reject(&s, &tx.as_advanced_builder().set_outputs_data(data).build());
}
#[test]
fn duplicate_period_replay_reset_and_past_record_edits_are_rejected() {
    let mut s = setup();
    let tx = settlement(&mut s, 0, 100 * CKB as u128);
    let bytes = tx.outputs_data().get(0).unwrap().raw_data();
    let current = policy::decode(&bytes).unwrap();
    let raw = current.records[0].raw.to_vec();
    let duplicate = state(s.proto, hash(&s.registry), &[raw.clone(), raw.clone()]);
    let old = s.context.create_cell(tx.outputs().get(0).unwrap(), bytes);
    let mut second = tx
        .clone()
        .as_advanced_builder()
        .set_inputs(vec![
            CellInput::new_builder().previous_output(old).build(),
            s.seed.clone(),
        ])
        .build();
    let mut data = second.outputs_data().into_iter().collect::<Vec<_>>();
    data[0] = duplicate.pack();
    second = second.as_advanced_builder().set_outputs_data(data).build();
    reject(&s, &second);
    let mut data = second.outputs_data().into_iter().collect::<Vec<_>>();
    data[0] = state(s.proto, hash(&s.registry), &[]).pack();
    reject(
        &s,
        &second.as_advanced_builder().set_outputs_data(data).build(),
    );
    let mut next = raw.clone();
    next[2..12].copy_from_slice(b"period-two");
    let mut changed = raw;
    changed[12] ^= 1;
    let mut data = second.outputs_data().into_iter().collect::<Vec<_>>();
    data[0] = state(s.proto, hash(&s.registry), &[changed, next]).pack();
    reject(
        &s,
        &second.as_advanced_builder().set_outputs_data(data).build(),
    );
}

#[test]
fn ten_recipient_points_batch_is_atomic_and_every_index_is_bound() {
    let mut s = setup();
    let first = record("period-ten", &s.header, 1, &s.points, &s.recipient, 1);
    let payout_len = 1 + 2 + s.recipient.as_slice().len() + 16 + 8 + 4;
    let count_at = first.len() - payout_len - 1;
    let amount_at = count_at - 48;
    let mut body = first[..count_at + 1].to_vec();
    for at in [amount_at, amount_at + 16] {
        body[at..at + 16].copy_from_slice(&10u128.to_le_bytes());
    }
    body[count_at] = 10;
    let mut recipients = Vec::new();
    for i in 1..=10u8 {
        let wallet = s
            .context
            .build_script(
                &s.context.cells_by_data_hash[&CellOutput::calc_data_hash(&ALWAYS_SUCCESS)].clone(),
                Bytes::from(vec![i + 10]),
            )
            .unwrap();
        let mut row = first[count_at + 1..].to_vec();
        row[0] = i;
        let len = wallet.as_slice().len();
        row[3..3 + len].copy_from_slice(wallet.as_slice());
        let end = row.len();
        row[end - 4..].copy_from_slice(&(i as u32).to_le_bytes());
        body.extend(row);
        recipients.push(wallet);
    }
    let bytes = state(s.proto, hash(&s.registry), &[body]);
    let old = s.context.create_cell(
        output(&s.ledger, 4000 * CKB, Some(&s.ledger)),
        state(s.proto, hash(&s.registry), &[]).into(),
    );
    let cap = policy::occupied(recipients[0].as_slice(), Some(s.points.as_slice()), 16).unwrap();
    let mut builder = TransactionBuilder::default()
        .input(CellInput::new_builder().previous_output(old).build())
        .input(s.seed.clone())
        .cell_deps(s.deps.clone())
        .header_dep(s.header.clone())
        .output(output(&s.ledger, 4000 * CKB, Some(&s.ledger)))
        .output_data(bytes.pack());
    for recipient in recipients {
        builder = builder
            .output(output(&recipient, cap, Some(&s.points)))
            .output_data(1u128.to_le_bytes().to_vec().pack());
    }
    builder = builder
        .output(output(&s.actor, 20000 * CKB - 10 * cap - CKB, None))
        .output_data(Bytes::new().pack());
    let tx = s.context.complete_tx(builder.build());
    pass(&s, &tx);
    let mut data = tx.outputs_data().into_iter().collect::<Vec<_>>();
    data[10] = 2u128.to_le_bytes().to_vec().pack();
    reject(&s, &tx.as_advanced_builder().set_outputs_data(data).build());
}
#[test]
fn old_points_inputs_unaccepted_udts_and_foreign_protocol_assets_fail_closed() {
    let mut s = setup();
    let tx = settlement(&mut s, 1, 2);
    let old = s.context.create_cell(
        output(&s.actor, 1000 * CKB, Some(&s.points)),
        1u128.to_le_bytes().to_vec().into(),
    );
    let attack = s.context.complete_tx(
        tx.as_advanced_builder()
            .input(CellInput::new_builder().previous_output(old).build())
            .build(),
    );
    reject(&s, &attack);
    let mut s = setup();
    let tx = settlement(&mut s, 2, 2);
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 2000 * CKB, Some(&s.protocol_type)),
        protocol(&[hash(&s.actor)], s.points.code_hash().unpack(), vec![]).into(),
    );
    reject(&s, &tx);
    let mut s = setup();
    let tx = settlement(&mut s, 1, 2);
    let foreign = s
        .points
        .clone()
        .as_builder()
        .args(vec![55u8; 32].pack())
        .build();
    let mut outputs = tx.outputs().into_iter().collect::<Vec<_>>();
    outputs[1] = outputs[1]
        .clone()
        .as_builder()
        .type_(Some(foreign).pack())
        .build();
    reject(&s, &tx.as_advanced_builder().set_outputs(outputs).build());
}
fn sign_group(tx: TransactionView, key: &Privkey, indices: &[usize]) -> TransactionView {
    let first = indices[0];
    let mut witnesses: Vec<Bytes> = tx.witnesses().into_iter().map(|w| w.raw_data()).collect();
    witnesses.resize(witnesses.len().max(tx.inputs().len()), Bytes::new());
    let original = if witnesses[first].is_empty() {
        WitnessArgs::default()
    } else {
        WitnessArgs::from_slice(&witnesses[first]).unwrap()
    };
    let zeroed = original
        .clone()
        .as_builder()
        .lock(Some(Bytes::from(vec![0; 65])).pack())
        .build()
        .as_bytes();
    let mut hasher = new_blake2b();
    hasher.update(tx.hash().as_slice());
    hasher.update(&(zeroed.len() as u64).to_le_bytes());
    hasher.update(&zeroed);
    for index in indices
        .iter()
        .skip(1)
        .copied()
        .chain(tx.inputs().len()..witnesses.len())
    {
        let witness = &witnesses[index];
        hasher.update(&(witness.len() as u64).to_le_bytes());
        hasher.update(witness);
    }
    let mut message = [0; 32];
    hasher.finalize(&mut message);
    let sig = key.sign_recoverable(&H256::from(message)).unwrap();
    witnesses[first] = original
        .as_builder()
        .lock(Some(Bytes::from(sig.serialize())).pack())
        .build()
        .as_bytes();
    tx.as_advanced_builder()
        .set_witnesses(witnesses.into_iter().map(|w| w.pack()).collect())
        .build()
}
fn with_acp(s: &mut Setup) -> Privkey {
    let key = Privkey::from_slice(&[1; 32]); // Public synthetic test key, never a wallet.
    let dir = std::path::PathBuf::from(
        std::env::var("CKBOOST_ACP_ASSET_DIR").expect("reviewed official ACP cache"),
    );
    let bytes = std::fs::read(dir.join("anyone_can_pay")).unwrap();
    let code = s.context.deploy_cell(bytes.into());
    let pubkey = key.pubkey().unwrap().serialize();
    s.actor = s
        .context
        .build_script(&code, Bytes::copy_from_slice(&blake2b_256(pubkey)[..20]))
        .unwrap();
    let secp = s
        .context
        .deploy_cell(std::fs::read(dir.join("secp256k1_data")).unwrap().into());
    s.deps.push(dep(code));
    s.deps.push(dep(secp));
    s.context.create_cell_with_out_point(
        s.seed.previous_output(),
        output(&s.actor, 20000 * CKB, None),
        Bytes::new(),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 2000 * CKB, Some(&s.protocol_type)),
        protocol(
            &[hash(&s.actor)],
            s.points.code_hash().unpack(),
            vec![s.udt.as_slice().to_vec()],
        )
        .into(),
    );
    key
}
#[test]
fn real_acp_signed_creation_and_payment_pass_but_unsigned_spend_fails_wallet_lock() {
    let mut s = setup();
    let key = with_acp(&mut s);
    let tx = creation(&mut s);
    reject(&s, &tx);
    pass(&s, &sign_group(tx, &key, &[0]));
    let tx = settlement(&mut s, 1, 2);
    reject(&s, &tx);
    pass(&s, &sign_group(tx, &key, &[1]));
}
#[test]
fn real_acp_unsigned_equal_capacity_is_not_ledger_admin_authority() {
    let mut s = setup();
    with_acp(&mut s);
    let control = s.context.complete_tx(
        TransactionBuilder::default()
            .input(s.seed.clone())
            .cell_deps(s.deps.clone())
            .output(output(&s.actor, 20000 * CKB, None))
            .output_data(Bytes::new().pack())
            .build(),
    );
    pass(&s, &control);
    let mut body = record(
        "zero-winner",
        &s.header,
        0,
        &s.points,
        &s.recipient,
        100 * CKB as u128,
    );
    let row_len = 1 + 2 + s.recipient.as_slice().len() + 16 + 8 + 4;
    let count_at = body.len() - row_len - 1;
    let amount_at = count_at - 48;
    body[amount_at + 16..amount_at + 32].fill(0);
    body[amount_at + 32..amount_at + 48].copy_from_slice(&(100u128 * CKB as u128).to_le_bytes());
    body[count_at] = 0;
    body.truncate(count_at + 1);
    let old = s.context.create_cell(
        output(&s.ledger, 2000 * CKB, Some(&s.ledger)),
        state(s.proto, hash(&s.registry), &[]).into(),
    );
    let attack = s.context.complete_tx(
        TransactionBuilder::default()
            .input(CellInput::new_builder().previous_output(old).build())
            .input(s.seed.clone())
            .cell_deps(s.deps.clone())
            .header_dep(s.header.clone())
            .output(output(&s.ledger, 2000 * CKB, Some(&s.ledger)))
            .output_data(state(s.proto, hash(&s.registry), &[body]).pack())
            .output(output(&s.actor, 20000 * CKB, None))
            .output_data(Bytes::new().pack())
            .build(),
    );
    reject(&s, &attack);
}
