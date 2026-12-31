#![cfg(feature = "vm-tests")]
use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_types::{
        bytes::Bytes,
        core::{ScriptHashType, TransactionBuilder, TransactionView},
        packed::*,
        prelude::*,
    },
    context::Context,
};
use ckboost_reward_workflow::{codec::*, hash, QA_PROTOCOL};
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};
const CKB: u64 = 100_000_000;
#[path = "fixtures/campaign.rs"]
mod campaign;
fn hex(s: &str) -> Vec<u8> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}
fn hx(b: &[u8]) -> String {
    let mut out = String::from("0x");
    for n in b {
        out.push_str(&format!("{n:02x}"))
    }
    out
}
fn table(parts: Vec<Vec<u8>>) -> Vec<u8> {
    let header = (parts.len() + 1) * 4;
    let mut b = ((header + parts.iter().map(Vec::len).sum::<usize>()) as u32)
        .to_le_bytes()
        .to_vec();
    let mut at = header;
    for p in &parts {
        b.extend((at as u32).to_le_bytes());
        at += p.len()
    }
    for p in parts {
        b.extend(p)
    }
    b
}
fn dynv(p: Vec<Vec<u8>>) -> Vec<u8> {
    if p.is_empty() {
        4u32.to_le_bytes().to_vec()
    } else {
        table(p)
    }
}
fn hashes(p: &[[u8; 32]]) -> Vec<u8> {
    let mut b = (p.len() as u32).to_le_bytes().to_vec();
    for h in p {
        b.extend(h)
    }
    b
}
fn conn(a: [u8; 32]) -> Vec<u8> {
    table(vec![a.to_vec(), QA_PROTOCOL.to_vec()])
}
fn sc(code: [u8; 32], args: Vec<u8>) -> Script {
    Script::new_builder()
        .code_hash(code.pack())
        .hash_type(ScriptHashType::Type.into())
        .args(args.pack())
        .build()
}
fn output(lock: &Script, capacity: u64, typ: Option<&Script>) -> CellOutput {
    CellOutput::new_builder()
        .capacity(capacity.pack())
        .lock(lock.clone())
        .type_(typ.cloned().pack())
        .build()
}
fn protocol(
    actor: &Script,
    campaign: &Script,
    campaign_lock: &Script,
    user_code: [u8; 32],
    points_code: [u8; 32],
    accepted: Vec<Vec<u8>>,
) -> Vec<u8> {
    let mut codes = vec![vec![9; 32]; 8];
    codes[1] = campaign_lock.code_hash().as_slice().to_vec();
    codes[2] = campaign.code_hash().as_slice().to_vec();
    codes[4] = user_code.to_vec();
    codes[5] = points_code.to_vec();
    codes.push(dynv(accepted));
    codes.push(dynv(vec![]));
    table(vec![
        hashes(&[[3; 32]]),
        hashes(&[]),
        table(vec![
            0u32.to_le_bytes().to_vec(),
            0u64.to_le_bytes().to_vec(),
        ]),
        dynv(vec![]),
        0u64.to_le_bytes().to_vec(),
        table(vec![
            hashes(&[hash(actor.as_slice())]),
            table(codes),
            vec![0; 8],
            vec![0; 16],
            hashes(&[]),
        ]),
    ])
}
fn campaign_data() -> Vec<u8> {
    let q = table(vec![
        1u32.to_le_bytes().to_vec(),
        vec![],
        dynv(vec![]),
        hashes(&[[4; 32]]),
        vec![0; 8],
        vec![1],
        dynv(vec![]),
        vec![0; 16],
        1u32.to_le_bytes().to_vec(),
    ]);
    table(vec![
        vec![0; 32],
        hashes(&[]),
        vec![0; 8],
        vec![0; 8],
        vec![0; 8],
        dynv(vec![]),
        vec![],
        vec![0],
        dynv(vec![q]),
        vec![0; 4],
        vec![0; 4],
    ])
}
fn state(actor: &Script) -> State {
    State {
        owner: hash(actor.as_slice()),
        revision: 0,
        concluded: false,
        assets: vec![vec![]],
        quotas: vec![Quota {
            quest: 1,
            balances: vec![0],
        }],
        reviewers: vec![],
        awards: vec![],
    }
}
fn next(s: &State) -> State {
    let mut n = s.clone();
    n.revision += 1;
    n
}
fn occupied(s: &Script, data: &[u8]) -> u64 {
    (74 + 2 * s.args().raw_data().len() + data.len()) as u64 * CKB
}
struct Setup {
    context: Context,
    actor: Script,
    state: Script,
    actor_point: OutPoint,
    protocol_point: OutPoint,
    campaign_point: OutPoint,
    deps: Vec<CellDep>,
    code_point: OutPoint,
    campaign: Script,
    campaign_lock: Script,
    always: Script,
}
fn setup() -> Setup {
    let mut context = Context::default();
    let always_point = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let always = context.build_script(&always_point, Bytes::new()).unwrap();
    let actor = context
        .build_script(&always_point, Bytes::from(vec![1]))
        .unwrap();
    let elf = std::fs::read(
        std::env::var("CKBOOST_REWARD_WORKFLOW_BIN").expect("exact newly built executable"),
    )
    .unwrap();
    let code_point = context.deploy_cell(elf.into());
    let actor_point = context.create_cell(output(&actor, 100_000 * CKB, None), Bytes::new());
    let first = CellInput::new_builder()
        .previous_output(actor_point.clone())
        .build();
    let mut seed = first.as_slice().to_vec();
    seed.extend(0u64.to_le_bytes());
    let campaign = sc([0x77; 32], conn([3; 32]));
    let campaign_lock = sc([0x88; 32], conn(hash(actor.as_slice())));
    let mut args = hash(&seed).to_vec();
    args.extend(QA_PROTOCOL);
    args.extend(hash(campaign.as_slice()));
    let state = context
        .build_script_with_hash_type(&code_point, ScriptHashType::Data2, Bytes::from(args))
        .unwrap();
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    assert_eq!(hash(ptype.as_slice()), QA_PROTOCOL);
    let protocol_point = context.create_cell(
        output(&actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &actor,
            &campaign,
            &campaign_lock,
            [0x99; 32],
            [0xaa; 32],
            vec![],
        )
        .into(),
    );
    let campaign_point = context.create_cell(
        output(&campaign_lock, 1000 * CKB, Some(&campaign)),
        campaign_data().into(),
    );
    let deps = vec![
        CellDep::new_builder().out_point(always_point).build(),
        CellDep::new_builder().out_point(code_point.clone()).build(),
        CellDep::new_builder()
            .out_point(protocol_point.clone())
            .build(),
        CellDep::new_builder()
            .out_point(campaign_point.clone())
            .build(),
    ];
    Setup {
        context,
        actor,
        state,
        actor_point,
        protocol_point,
        campaign_point,
        deps,
        code_point,
        campaign,
        campaign_lock,
        always,
    }
}
fn tx(s: &mut Setup, before: Option<&State>, after: &State) -> TransactionView {
    let data = encode(after);
    let outcap = occupied(&s.state, &data).max(2000 * CKB) + after.quotas[0].balances[0] as u64;
    let mut inputs = vec![CellInput::new_builder()
        .previous_output(s.actor_point.clone())
        .build()];
    let mut total = 100_000 * CKB;
    if let Some(b) = before {
        let cell = s.context.create_cell(
            output(
                &s.state,
                2000 * CKB + b.quotas[0].balances[0] as u64,
                Some(&s.state),
            ),
            encode(b).into(),
        );
        inputs.push(CellInput::new_builder().previous_output(cell).build());
        total += 2000 * CKB + b.quotas[0].balances[0] as u64;
    }
    let outcap = if before.is_some() {
        outcap
    } else {
        occupied(&s.state, &data)
    };
    TransactionBuilder::default()
        .set_inputs(inputs)
        .set_outputs(vec![
            output(&s.state, outcap, Some(&s.state)),
            output(&s.actor, total - outcap - 10000, None),
        ])
        .set_outputs_data(vec![data.pack(), Bytes::new().pack()])
        .set_cell_deps(s.deps.clone())
        .build()
}
fn pass(s: &Setup, t: &TransactionView) {
    let c = s
        .context
        .verify_tx(t, 200_000_000)
        .expect("valid actual VM transition");
    println!("workflow cycles {c}");
}
fn reject(s: &Setup, t: &TransactionView) {
    assert!(s.context.verify_tx(t, 200_000_000).is_err());
}
#[test]
fn initialize_exact_scope_and_type_id() {
    let mut s = setup();
    let initial = state(&s.actor);
    let t = tx(&mut s, None, &initial);
    pass(&s, &t);
    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    outputs.push(outputs[0].clone());
    reject(&s, &t.as_advanced_builder().set_outputs(outputs).build());
}
#[test]
fn update_permission_funding_and_no_winner_conclusion() {
    let mut s = setup();
    let b = state(&s.actor);
    let mut n = next(&b);
    n.reviewers.push(Reviewer {
        lock: [7; 32],
        edit: true,
        accepted: false,
    });
    let t = tx(&mut s, Some(&b), &n);
    pass(&s, &t);
    let mut d = next(&b);
    d.quotas[0].balances[0] = 100 * CKB as u128;
    let t = tx(&mut s, Some(&b), &d);
    pass(&s, &t);
    let mut c = next(&d);
    c.concluded = true;
    let t = tx(&mut s, Some(&d), &c);
    pass(&s, &t);
}
#[test]
fn wrong_qa_protocol_and_spent_authority_fail() {
    let mut s = setup();
    let b = state(&s.actor);
    let mut n = next(&b);
    n.concluded = true;
    let t = tx(&mut s, Some(&b), &n);
    let mut deps = t
        .cell_deps()
        .into_iter()
        .filter(|d| d.out_point() != s.protocol_point)
        .collect::<Vec<_>>();
    reject(
        &s,
        &t.clone()
            .as_advanced_builder()
            .set_cell_deps(deps.clone())
            .build(),
    );
    deps = t.cell_deps().into_iter().collect();
    let mut inputs = t.inputs().into_iter().collect::<Vec<_>>();
    inputs.push(
        CellInput::new_builder()
            .previous_output(s.protocol_point.clone())
            .build(),
    );
    reject(
        &s,
        &t.as_advanced_builder()
            .set_inputs(inputs)
            .set_cell_deps(deps)
            .build(),
    );
}
#[test]
fn cannot_publish_unapproved_or_misdirected_winner() {
    let mut s = setup();
    let mut b = state(&s.actor);
    b.quotas[0].balances[0] = 100 * CKB as u128;
    let mut n = next(&b);
    n.concluded = true;
    n.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: s.actor.as_slice().to_vec(),
        rank: 1,
        amounts: vec![50 * CKB as u128],
        mainnet_ckb: 0,
        claimed: false,
    });
    let t = tx(&mut s, Some(&b), &n);
    reject(&s, &t);
    let user = sc([0x99; 32], conn([4; 32]));
    let point = s
        .context
        .create_cell(output(&s.actor, 1000 * CKB, Some(&user)), Bytes::new());
    let dep = CellDep::new_builder().out_point(point).build();
    let t = t.as_advanced_builder().cell_dep(dep).build();
    pass(&s, &t);
}
#[test]
fn state_storage_and_native_funds_cannot_be_drained_or_redirected() {
    let mut s = setup();
    let b = state(&s.actor);
    let mut n = next(&b);
    n.concluded = true;
    let t = tx(&mut s, Some(&b), &n);
    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    let cap: u64 = outputs[0].capacity().unpack();
    outputs[0] = outputs[0]
        .clone()
        .as_builder()
        .capacity((cap - CKB).pack())
        .build();
    let change: u64 = outputs[1].capacity().unpack();
    outputs[1] = outputs[1]
        .clone()
        .as_builder()
        .capacity((change + CKB).pack())
        .build();
    reject(&s, &t.as_advanced_builder().set_outputs(outputs).build());
}
#[test]
fn view_only_reviewer_cannot_conclude() {
    let mut s = setup();
    let b = state(&s.actor);
    let mut n = next(&b);
    n.concluded = true;
    let foreign = s
        .context
        .build_script(&s.deps[0].out_point(), Bytes::from(vec![2]))
        .unwrap();
    let mut b = b;
    b.reviewers.push(Reviewer {
        lock: hash(foreign.as_slice()),
        edit: false,
        accepted: true,
    });
    n.reviewers = b.reviewers.clone();
    let point = s
        .context
        .create_cell(output(&foreign, 100_000 * CKB, None), Bytes::new());
    let t = tx(&mut s, Some(&b), &n);
    let mut inputs = t.inputs().into_iter().collect::<Vec<_>>();
    inputs[0] = CellInput::new_builder().previous_output(point).build();
    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    outputs[1] = outputs[1].clone().as_builder().lock(foreign).build();
    reject(
        &s,
        &t.as_advanced_builder()
            .set_inputs(inputs)
            .set_outputs(outputs)
            .build(),
    );
}

fn omni(s: &mut Setup) -> Script {
    let dir = PathBuf::from(
        std::env::var("CKBOOST_REWARD_WORKFLOW_ASSETS")
            .expect("reviewed public OmniLock fixture files"),
    );
    let typ = sc(
        hex("00000000000000000000000000000000000000000000000000545950455f4944")
            .try_into()
            .unwrap(),
        hex("761f51fc9cd6a504c32c6ae64b3746594d1af27629b427c5ccf6c9a725a89144"),
    );
    let point = s.context.create_cell(
        output(&s.always, 200_000 * CKB, Some(&typ)),
        std::fs::read(dir.join("omnilock.elf")).unwrap().into(),
    );
    s.deps.push(CellDep::new_builder().out_point(point).build());
    for i in 0..2 {
        let point = s.context.deploy_cell(
            std::fs::read(dir.join(format!("omni-dep-{i}.elf")))
                .unwrap()
                .into(),
        );
        s.deps.push(CellDep::new_builder().out_point(point).build());
    }
    let mut args = vec![0x12];
    args.extend(hex("19e7e376e7c213b7e7e7e46cc70a5dd086daff2a"));
    args.push(0);
    sc(hash(typ.as_slice()), args)
}
fn signed(s: &Setup, t: TransactionView) -> TransactionView {
    signed_at(s, t, 0)
}
fn signed_at(s: &Setup, t: TransactionView, actor_index: usize) -> TransactionView {
    let placeholder = vec![0; 85];
    let w = WitnessArgs::new_builder()
        .lock(Some(Bytes::from(placeholder)).pack())
        .build();
    let mut witnesses = vec![Bytes::new().pack(); t.inputs().len()];
    witnesses[actor_index] = w.as_bytes().pack();
    let t = t.as_advanced_builder().set_witnesses(witnesses).build();
    let mut cells = Vec::new();
    for input in t.inputs() {
        let p = input.previous_output();
        let (o, d) = s.context.get_cell(&p).unwrap();
        cells.push(format!(
            r#"{{"outPoint":"{}","cellOutput":"{}","outputData":"{}"}}"#,
            hx(p.as_slice()),
            hx(o.as_slice()),
            hx(&d)
        ));
    }
    let request = format!(
        r#"{{"transaction":"{}","cells":[{}]}}"#,
        hx(t.data().as_slice()),
        cells.join(",")
    );
    let helper = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/sign-synthetic.cjs");
    let mut child = Command::new(
        std::env::var("CKBOOST_REWARD_WORKFLOW_NODE").unwrap_or_else(|_| "node".into()),
    )
    .arg(helper)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(request.as_bytes())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    Transaction::from_slice(&hex(std::str::from_utf8(&result.stdout).unwrap()))
        .unwrap()
        .into_view()
}
fn points(s: &mut Setup) -> Script {
    let elf = std::fs::read(
        std::env::var("CKBOOST_REWARD_WORKFLOW_POINTS").expect("unchanged reviewed Points ELF"),
    )
    .unwrap();
    assert_eq!(
        hx(&hash(&elf)),
        "0xb61c56ff5d0b9d036f0db63d67ec9cf9d8cb62a20d9de1830659b92261bb150b"
    );
    // Match the Points Type ID pinned by the independent Testnet client.
    let code_type = sc(
        hex("00000000000000000000000000000000000000000000000000545950455f4944")
            .try_into()
            .unwrap(),
        hex("c9abd34829d90d4eb1dc28b70e7378df447d26b41d17656362b8fabef226caff"),
    );
    assert_eq!(
        hx(&hash(code_type.as_slice())),
        "0xfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e"
    );
    let point = s.context.create_cell(
        output(&s.always, 200_000 * CKB, Some(&code_type)),
        elf.into(),
    );
    s.deps.push(CellDep::new_builder().out_point(point).build());
    let token = sc(hash(code_type.as_slice()), QA_PROTOCOL.to_vec());
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &s.actor,
            &s.campaign,
            &s.campaign_lock,
            [0x99; 32],
            hash(code_type.as_slice()),
            vec![],
        )
        .into(),
    );
    token
}
fn rebalance(s: &Setup, t: TransactionView) -> TransactionView {
    let incoming = t
        .inputs()
        .into_iter()
        .map(|i| {
            let (o, _) = s.context.get_cell(&i.previous_output()).unwrap();
            let c: u64 = o.capacity().unpack();
            c
        })
        .sum::<u64>();
    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    let others = outputs
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != 1)
        .map(|(_, o)| {
            let c: u64 = o.capacity().unpack();
            c
        })
        .sum::<u64>();
    outputs[1] = outputs[1]
        .clone()
        .as_builder()
        .capacity((incoming - others - 10000).pack())
        .build();
    t.as_advanced_builder().set_outputs(outputs).build()
}
#[test]
fn unchanged_points_transfer_funds_exact_quest_escrow() {
    let mut s = setup();
    let token = points(&mut s);
    let mut b = state(&s.actor);
    b.assets.push(token.as_slice().to_vec());
    b.quotas[0].balances.push(0);
    let mut n = next(&b);
    n.quotas[0].balances[1] = 100;
    let actor_token = s.context.create_cell(
        output(&s.actor, 300 * CKB, Some(&token)),
        Bytes::from(100u128.to_le_bytes().to_vec()),
    );
    let t = tx(&mut s, Some(&b), &n)
        .as_advanced_builder()
        .input(
            CellInput::new_builder()
                .previous_output(actor_token)
                .build(),
        )
        .output(output(&s.state, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(100u128.to_le_bytes().to_vec()).pack())
        .build();
    let t = rebalance(&s, t);
    pass(&s, &t);
    let mut values = t.outputs_data().into_iter().collect::<Vec<_>>();
    values[2] = Bytes::from(99u128.to_le_bytes().to_vec()).pack();
    reject(
        &s,
        &t.as_advanced_builder().set_outputs_data(values).build(),
    );
}
#[test]
fn points_claim_preserves_token_storage_even_after_amount_reaches_zero() {
    let mut s = setup();
    let token = points(&mut s);
    let mut b = state(&s.actor);
    b.assets.push(token.as_slice().to_vec());
    b.quotas[0].balances.push(100);
    b.concluded = true;
    b.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: s.actor.as_slice().to_vec(),
        rank: 1,
        amounts: vec![0, 100],
        mainnet_ckb: 0,
        claimed: false,
    });
    let mut n = next(&b);
    n.awards[0].claimed = true;
    n.quotas[0].balances[1] = 0;
    let escrow = s.context.create_cell(
        output(&s.state, 300 * CKB, Some(&token)),
        Bytes::from(100u128.to_le_bytes().to_vec()),
    );
    let t = tx(&mut s, Some(&b), &n)
        .as_advanced_builder()
        .input(CellInput::new_builder().previous_output(escrow).build())
        .output(output(&s.state, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(0u128.to_le_bytes().to_vec()).pack())
        .output(output(&s.actor, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(100u128.to_le_bytes().to_vec()).pack())
        .build();
    let t = rebalance(&s, t);
    pass(&s, &t);
    // Delisting cannot confiscate an already funded, published prize.
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &s.actor,
            &s.campaign,
            &s.campaign_lock,
            [0x99; 32],
            [0x55; 32],
            vec![],
        )
        .into(),
    );
    pass(&s, &t);

    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    outputs[2] = outputs[2]
        .clone()
        .as_builder()
        .capacity((299 * CKB).pack())
        .build();
    let bad = rebalance(
        &s,
        t.clone().as_advanced_builder().set_outputs(outputs).build(),
    );
    reject(&s, &bad);
    let mut records = n.clone();
    records.awards[0].claimed = false;
    let old = tx(&mut s, Some(&n), &records);
    reject(&s, &old);
}
#[test]
fn token_reclaim_keeps_pending_winner_balance_and_rejects_unaccepted_asset() {
    let mut s = setup();
    let token = points(&mut s);
    let mut b = state(&s.actor);
    b.assets.push(token.as_slice().to_vec());
    b.quotas[0].balances.push(100);
    b.concluded = true;
    b.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: s.actor.as_slice().to_vec(),
        rank: 1,
        amounts: vec![0, 30],
        mainnet_ckb: 0,
        claimed: false,
    });
    let mut n = next(&b);
    n.quotas[0].balances[1] = 30;
    let escrow = s.context.create_cell(
        output(&s.state, 300 * CKB, Some(&token)),
        Bytes::from(100u128.to_le_bytes().to_vec()),
    );
    let t = tx(&mut s, Some(&b), &n)
        .as_advanced_builder()
        .input(CellInput::new_builder().previous_output(escrow).build())
        .output(output(&s.state, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(30u128.to_le_bytes().to_vec()).pack())
        .output(output(&s.actor, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(70u128.to_le_bytes().to_vec()).pack())
        .build();
    let t = rebalance(&s, t);
    pass(&s, &t);
    let mut invalid = n.clone();
    invalid.assets[1] = sc([0x55; 32], vec![]).as_slice().to_vec();
    let invalid = tx(&mut s, Some(&b), &invalid);
    reject(&s, &invalid);
}
#[test]
fn real_omnilock_signed_native_claim_and_unsigned_rejection() {
    let mut s = setup();
    let owner = s.actor.clone();
    let recipient = omni(&mut s);
    let mut b = state(&owner);
    b.concluded = true;
    b.quotas[0].balances[0] = 100 * CKB as u128;
    b.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: recipient.as_slice().to_vec(),
        rank: 1,
        amounts: vec![30 * CKB as u128],
        mainnet_ckb: 0,
        claimed: false,
    });
    s.actor = recipient;
    s.actor_point = s
        .context
        .create_cell(output(&s.actor, 100_000 * CKB, None), Bytes::new());
    let mut n = next(&b);
    n.awards[0].claimed = true;
    n.quotas[0].balances[0] -= 30 * CKB as u128;
    let t = tx(&mut s, Some(&b), &n);
    reject(&s, &t);
    let valid = signed(&s, t);
    pass(&s, &valid);
    let mut altered = valid.outputs().into_iter().collect::<Vec<_>>();
    altered[1] = altered[1].clone().as_builder().lock(owner).build();
    reject(
        &s,
        &valid.as_advanced_builder().set_outputs(altered).build(),
    );
}
#[test]
fn real_omnilock_owner_reclaims_only_unused_native_rewards() {
    let mut s = setup();
    let actor = omni(&mut s);
    s.actor = actor.clone();
    s.actor_point = s
        .context
        .create_cell(output(&actor, 100_000 * CKB, None), Bytes::new());
    s.campaign_lock = sc([0x88; 32], conn(hash(actor.as_slice())));
    s.context.create_cell_with_out_point(
        s.campaign_point.clone(),
        output(&s.campaign_lock, 1000 * CKB, Some(&s.campaign)),
        campaign_data().into(),
    );
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &actor,
            &s.campaign,
            &s.campaign_lock,
            [0x99; 32],
            [0xaa; 32],
            vec![],
        )
        .into(),
    );
    let mut b = state(&actor);
    b.concluded = true;
    b.quotas[0].balances[0] = 100 * CKB as u128;
    b.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: actor.as_slice().to_vec(),
        rank: 1,
        amounts: vec![30 * CKB as u128],
        mainnet_ckb: 0,
        claimed: false,
    });
    let mut n = next(&b);
    n.quotas[0].balances[0] = 30 * CKB as u128;
    let t = tx(&mut s, Some(&b), &n);
    let t = signed(&s, t);
    pass(&s, &t);
    let mut empty = n.clone();
    empty.quotas[0].balances[0] = 0;
    let t = tx(&mut s, Some(&b), &empty);
    let t = signed(&s, t);
    reject(&s, &t);
}

#[test]
fn accepted_udt_requires_the_complete_script_and_exact_balance() {
    let mut s = setup();
    let token = s
        .context
        .build_script(&s.deps[0].out_point(), Bytes::from(vec![0xee]))
        .unwrap();
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &s.actor,
            &s.campaign,
            &s.campaign_lock,
            [0x99; 32],
            [0xaa; 32],
            vec![token.as_slice().to_vec()],
        )
        .into(),
    );
    let mut b = state(&s.actor);
    b.assets.push(token.as_slice().to_vec());
    b.quotas[0].balances.push(0);
    let mut n = next(&b);
    n.quotas[0].balances[1] = 100;
    let funding = s.context.create_cell(
        output(&s.actor, 300 * CKB, Some(&token)),
        Bytes::from(100u128.to_le_bytes().to_vec()),
    );
    let t = tx(&mut s, Some(&b), &n)
        .as_advanced_builder()
        .input(CellInput::new_builder().previous_output(funding).build())
        .output(output(&s.state, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(100u128.to_le_bytes().to_vec()).pack())
        .build();
    let t = rebalance(&s, t);
    pass(&s, &t);
    let foreign = token
        .as_builder()
        .args(Bytes::from(vec![0xef]).pack())
        .build();
    let mut outputs = t.outputs().into_iter().collect::<Vec<_>>();
    outputs[2] = outputs[2]
        .clone()
        .as_builder()
        .type_(Some(foreign).pack())
        .build();
    reject(
        &s,
        &t.clone().as_advanced_builder().set_outputs(outputs).build(),
    );
    let mut impossible = n;
    impossible.quotas[0].balances[1] = 101;
    let mut values = t.outputs_data().into_iter().collect::<Vec<_>>();
    values[0] = Bytes::from(encode(&impossible)).pack();
    values[2] = Bytes::from(101u128.to_le_bytes().to_vec()).pack();
    reject(
        &s,
        &t.as_advanced_builder().set_outputs_data(values).build(),
    );
}

#[test]
fn maximum_sixty_four_winners_fit_the_real_vm_budget() {
    let mut s = setup();
    let mut before = state(&s.actor);
    before.quotas[0].balances[0] = 100 * CKB as u128;
    let mut after = next(&before);
    after.concluded = true;
    let mut ids = Vec::new();
    for n in 1u8..=64 {
        let id = [n; 32];
        ids.push(id);
        after.awards.push(Award {
            quest: 1,
            user: id,
            lock: s.actor.as_slice().to_vec(),
            rank: 0,
            amounts: vec![CKB as u128],
            mainnet_ckb: 0,
            claimed: false,
        });
        let user = sc([0x99; 32], conn(id));
        let point = s
            .context
            .create_cell(output(&s.actor, 1000 * CKB, Some(&user)), Bytes::new());
        s.deps.push(CellDep::new_builder().out_point(point).build());
    }
    let mut raw = campaign_data();
    let q = table(vec![
        1u32.to_le_bytes().to_vec(),
        vec![],
        dynv(vec![]),
        hashes(&ids),
        vec![0; 8],
        vec![1],
        dynv(vec![]),
        vec![0; 16],
        64u32.to_le_bytes().to_vec(),
    ]);
    raw = table(vec![
        vec![0; 32],
        hashes(&[]),
        vec![0; 8],
        vec![0; 8],
        vec![0; 8],
        dynv(vec![]),
        vec![],
        vec![0],
        dynv(vec![q]),
        vec![0; 4],
        vec![0; 4],
    ]);
    s.context.create_cell_with_out_point(
        s.campaign_point.clone(),
        output(&s.campaign_lock, 100_000 * CKB, Some(&s.campaign)),
        raw.into(),
    );
    let t = tx(&mut s, Some(&before), &after);
    pass(&s, &t);
}

#[test]
fn combined_asset_totals_cannot_overflow() {
    let mut s = setup();
    let token = s
        .context
        .build_script(&s.deps[0].out_point(), Bytes::from(vec![0xee]))
        .unwrap();
    let ptype = sc(
        hex("53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa")
            .try_into()
            .unwrap(),
        hex("53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"),
    );
    s.context.create_cell_with_out_point(
        s.protocol_point.clone(),
        output(&s.actor, 1000 * CKB, Some(&ptype)),
        protocol(
            &s.actor,
            &s.campaign,
            &s.campaign_lock,
            [0x99; 32],
            [0xaa; 32],
            vec![token.as_slice().to_vec()],
        )
        .into(),
    );
    let mut before = state(&s.actor);
    before.assets.push(token.as_slice().to_vec());
    before.quotas[0].balances.push(100);
    before.concluded = true;
    before.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: s.actor.as_slice().to_vec(),
        rank: 1,
        amounts: vec![0, 30],
        mainnet_ckb: 0,
        claimed: false,
    });
    let mut after = next(&before);
    after.quotas[0].balances[1] = 70;
    after.awards[0].claimed = true;
    let actor_token = s.context.create_cell(
        output(&s.actor, 300 * CKB, Some(&token)),
        Bytes::from((u128::MAX - 50).to_le_bytes().to_vec()),
    );
    let escrow = s.context.create_cell(
        output(&s.state, 300 * CKB, Some(&token)),
        Bytes::from(100u128.to_le_bytes().to_vec()),
    );
    let t = tx(&mut s, Some(&before), &after)
        .as_advanced_builder()
        .input(
            CellInput::new_builder()
                .previous_output(actor_token)
                .build(),
        )
        .input(CellInput::new_builder().previous_output(escrow).build())
        .output(output(&s.state, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(70u128.to_le_bytes().to_vec()).pack())
        .output(output(&s.actor, 300 * CKB, Some(&token)))
        .output_data(Bytes::from(u128::MAX.to_le_bytes().to_vec()).pack())
        .build();
    let t = rebalance(&s, t);
    reject(&s, &t);
}

#[test]
fn canonical_campaign_edit_acceptance_controls_actual_vm_deposit_and_conclusion() {
    for (edit,accepted,allowed) in [(false,false,false),(false,true,false),(true,false,false),(true,true,true)] {
        let mut s=setup();
        let owner=sc([0x66;32],vec![6]);
        let owner_hash=hash(owner.as_slice());let actor_hash=hash(s.actor.as_slice());
        // The actor is neither current admin nor the Organizer owner.
        let p=protocol(&owner,&s.campaign,&s.campaign_lock,[0x99;32],[0xaa;32],vec![]);
        let (output,_)=s.context.get_cell(&s.protocol_point).unwrap();
        s.context.create_cell_with_out_point(s.protocol_point.clone(),output,p.into());
        let raw=campaign_data();let fields=ckboost_reward_workflow::scope::fields(&raw,11).unwrap();let mut fields=fields.iter().map(|f|f.to_vec()).collect::<Vec<_>>();
        fields[1]=hashes(&ckboost_reviewer_access::encode(&[ckboost_reviewer_access::Reviewer{lock:actor_hash,edit,accepted}]).unwrap());
        let (output,_)=s.context.get_cell(&s.campaign_point).unwrap();
        s.context.create_cell_with_out_point(s.campaign_point.clone(),output,table(fields).into());
        let mut b=state(&s.actor);
        // A stale accepted Edit record in the old pool must not bypass the
        // current campaign's View/pending/revoked registry.
        b.reviewers.push(Reviewer{lock:actor_hash,edit:true,accepted:true});
        let mut n=next(&b);n.quotas[0].balances[0]=100*CKB as u128;
        let t=tx(&mut s,Some(&b),&n);
        if allowed{pass(&s,&t)}else{reject(&s,&t)}
        let mut n=next(&b);n.concluded=true;
        let t=tx(&mut s,Some(&b),&n);
        if allowed{pass(&s,&t)}else{reject(&s,&t)}
        let _=owner_hash;
    }
}
