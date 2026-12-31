// The VM runs the real workflow, OmniLock and token binaries offline. Only the
// campaign, profile, protocol and starting balances are synthetic fixtures.
use super::*;
use ckboost_reviewer_access::{encode as encode_staff, Reviewer as Assignment};

fn input(point: OutPoint) -> CellInput {
    CellInput::new_builder().previous_output(point).build()
}

fn prior(s: &mut Setup, t: &TransactionView, index: u32) -> CellInput {
    let point = OutPoint::new(t.hash(), index);
    s.context.create_cell_with_out_point(
        point.clone(),
        t.outputs().get(index as usize).unwrap(),
        t.outputs_data().get(index as usize).unwrap().raw_data(),
    );
    input(point)
}

fn set_staff(s: &mut Setup, assignments: &[Assignment]) {
    let raw = campaign_data();
    let mut fields = ckboost_reward_workflow::scope::fields(&raw, 11)
        .unwrap()
        .into_iter()
        .map(|f| f.to_vec())
        .collect::<Vec<_>>();
    fields[1] = hashes(&encode_staff(assignments).unwrap());
    let (output, _) = s.context.get_cell(&s.campaign_point).unwrap();
    let point = s.context.create_cell(output, table(fields).into());
    let dep = s
        .deps
        .iter_mut()
        .find(|d| d.out_point() == s.campaign_point)
        .unwrap();
    *dep = CellDep::new_builder().out_point(point.clone()).build();
    s.campaign_point = point;
}

#[test]
fn current_accepted_edit_alone_can_close_empty_pool_without_winners() {
    let mut s = setup();
    let reviewer = omni(&mut s);
    let lock = hash(reviewer.as_slice());
    let empty = state(&s.actor);
    assert_ne!(empty.owner, lock);
    let edit = Assignment {
        lock,
        edit: true,
        accepted: true,
    };
    set_staff(&mut s, &[edit.clone()]);
    let init = tx(&mut s, None, &empty);
    pass(&s, &init);

    // Mirror the workspace order: pool first, separate reviewer fee cell second.
    let pool = prior(&mut s, &init, 0);
    let funds = s
        .context
        .create_cell(output(&reviewer, 1000 * CKB, None), Bytes::new());
    let mut after = next(&empty);
    after.concluded = true;
    let close = TransactionBuilder::default()
        .input(pool)
        .input(input(funds))
        .output(init.outputs().get(0).unwrap())
        .output_data(encode(&after).pack())
        .output(output(&reviewer, 1000 * CKB - 100_000, None))
        .output_data(Bytes::new().pack())
        .set_cell_deps(s.deps.clone())
        .build();
    reject(&s, &close);
    pass(&s, &signed_at(&s, close.clone(), 1));

    // Re-sign each new campaign dependency so a bad signature cannot account for
    // the rejected View, pending Edit or removal. Revocation keeps the V2 marker.
    for staff in [
        vec![Assignment {
            edit: false,
            ..edit.clone()
        }],
        vec![Assignment {
            accepted: false,
            ..edit.clone()
        }],
        vec![],
    ] {
        set_staff(&mut s, &staff);
        let t = close
            .clone()
            .as_advanced_builder()
            .set_cell_deps(s.deps.clone())
            .build();
        let err = s
            .context
            .verify_tx(&signed_at(&s, t, 1), 200_000_000)
            .unwrap_err();
        assert!(
            err.to_string().contains("error code 4"),
            "expected workflow Permission, got {err}"
        );
    }
}

// Use the official Testnet xUDT ELF and the exact allowlisted QAUDT script.
fn qaudt(s: &mut Setup, pt: &Script) -> Script {
    let path = std::env::var_os("CKBOOST_REWARD_WORKFLOW_XUDT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../../audit/xudt-foundation-2026-12-05/xudt-official.elf")
        });
    let elf = std::fs::read(path).expect("official Testnet xUDT ELF");
    assert_eq!(
        hx(&hash(&elf)),
        "0x50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95"
    );
    let code_type = sc(
        hex("00000000000000000000000000000000000000000000000000545950455f4944")
            .try_into()
            .unwrap(),
        hex("44ec8b96663e06cc94c8c468a4d46d7d9af69eaf418f6390c9f11bb763dda0ae"),
    );
    let code = s
        .context
        .create_cell(output(&s.always, 40000 * CKB, Some(&code_type)), elf.into());
    s.deps.push(CellDep::new_builder().out_point(code).build());
    let token = sc(
        hash(code_type.as_slice()),
        hex("f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192"),
    );
    assert_eq!(
        hx(&hash(token.as_slice())),
        "0xb904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e"
    );
    let (out, _) = s.context.get_cell(&s.protocol_point).unwrap();
    let data = protocol(
        &s.actor,
        &s.campaign,
        &s.campaign_lock,
        [0x99; 32],
        pt.code_hash().unpack(),
        vec![token.as_slice().to_vec()],
    );
    s.context
        .create_cell_with_out_point(s.protocol_point.clone(), out, data.into());
    token
}

fn units(amount: u128) -> ckb_testtool::ckb_types::packed::Bytes {
    Bytes::from(amount.to_le_bytes().to_vec()).pack()
}

fn exercise_assets(native: u64, include_qaudt: bool, external: u64) {
    let mut s = setup();
    let recipient = omni(&mut s);
    let pt = points(&mut s);
    let mut tokens = vec![(pt.clone(), 10u128, 7u128)];
    if include_qaudt {
        tokens.push((qaudt(&mut s, &pt), 13, 5));
    }
    let mut empty = state(&s.actor);
    for (token, _, _) in &tokens {
        empty.assets.push(token.as_slice().to_vec());
        empty.quotas[0].balances.push(0);
    }
    let init = tx(&mut s, None, &empty);
    pass(&s, &init);
    let mut funded = next(&empty);
    funded.quotas[0].balances[0] = native as u128;
    let mut dep = TransactionBuilder::default()
        .input(prior(&mut s, &init, 0))
        .input(prior(&mut s, &init, 1));
    for (i, (token, balance, _)) in tokens.iter().enumerate() {
        let c = s.context.create_cell(
            output(&s.actor, 300 * CKB, Some(token)),
            units(*balance).raw_data(),
        );
        dep = dep.input(input(c));
        funded.quotas[0].balances[i + 1] = *balance;
    }
    let data = encode(&funded);
    dep = dep
        .output(output(
            &s.state,
            occupied(&s.state, &data) + native,
            Some(&s.state),
        ))
        .output_data(data.pack())
        .output(output(&s.actor, 100 * CKB, None))
        .output_data(Bytes::new().pack());
    for (token, balance, _) in &tokens {
        dep = dep
            .output(output(&s.state, 300 * CKB, Some(token)))
            .output_data(units(*balance));
    }
    let deposit = rebalance(&s, dep.set_cell_deps(s.deps.clone()).build());
    pass(&s, &deposit);

    let user = sc([0x99; 32], conn([4; 32]));
    let profile = s
        .context
        .create_cell(output(&recipient, 1000 * CKB, Some(&user)), Bytes::new());
    let mut published = next(&funded);
    published.concluded = true;
    let mut amounts = vec![native as u128];
    amounts.extend(tokens.iter().map(|(_, _, bonus)| *bonus));
    published.awards.push(Award {
        quest: 1,
        user: [4; 32],
        lock: recipient.as_slice().to_vec(),
        rank: 1,
        amounts,
        mainnet_ckb: external,
        claimed: false,
    });
    assert_eq!(
        reserved(&published).unwrap()[0],
        published.awards[0].amounts
    );
    let data = encode(&published);
    let storage = occupied(&s.state, &data);
    let mut publish = TransactionBuilder::default()
        .input(prior(&mut s, &deposit, 0))
        .input(prior(&mut s, &deposit, 1))
        .output(output(&s.state, storage + native, Some(&s.state)))
        .output_data(data.pack())
        .output(output(&s.actor, 100 * CKB, None))
        .output_data(Bytes::new().pack())
        .set_cell_deps(s.deps.clone())
        .cell_dep(CellDep::new_builder().out_point(profile).build());
    for (i, (token, balance, _)) in tokens.iter().enumerate() {
        publish = publish
            .input(prior(&mut s, &deposit, i as u32 + 2))
            .output(output(&s.state, 300 * CKB, Some(token)))
            .output_data(units(*balance));
    }
    let publish = rebalance(&s, publish.build());
    pass(&s, &publish);
    // External CKB is a declaration. Its value must never enter escrow or change.
    let change = |t: &TransactionView| -> u64 { t.outputs().get(1).unwrap().capacity().unpack() };
    assert_eq!(
        change(&deposit) - change(&publish),
        storage - occupied(&s.state, &encode(&funded)) + 10000
    );

    let mut paid = next(&published);
    paid.awards[0].claimed = true;
    paid.quotas[0].balances[0] = 0;
    let mut claim = TransactionBuilder::default().input(prior(&mut s, &publish, 0));
    let fee = s
        .context
        .create_cell(output(&recipient, 1000 * CKB, None), Bytes::new());
    claim = claim
        .input(input(fee))
        .output(output(&s.state, storage, Some(&s.state)))
        .output(output(&recipient, 100 * CKB, None))
        .set_cell_deps(s.deps.clone());
    for (i, (_, balance, bonus)) in tokens.iter().enumerate() {
        paid.quotas[0].balances[i + 1] = balance - bonus;
    }
    claim = claim
        .output_data(encode(&paid).pack())
        .output_data(Bytes::new().pack());
    for (i, (token, balance, bonus)) in tokens.iter().enumerate() {
        claim = claim
            .input(prior(&mut s, &publish, i as u32 + 2))
            .output(output(&s.state, 300 * CKB, Some(token)))
            .output_data(units(balance - bonus))
            .output(output(&recipient, 300 * CKB, Some(token)))
            .output_data(units(*bonus));
    }
    let claim = rebalance(&s, claim.build());
    assert_eq!(
        change(&claim) + tokens.len() as u64 * 300 * CKB,
        1000 * CKB + native - 10000
    );
    pass(&s, &signed_at(&s, claim.clone(), 1));

    // A real signature cannot turn an external declaration into a payout or
    // mark an award paid while leaving one of its asset slots behind.
    let mut invalid = paid.clone();
    if external > 0 {
        invalid.awards[0].mainnet_ckb = 0;
    } else {
        invalid.quotas[0].balances[0] = native as u128;
    }
    let mut data = claim.outputs_data().into_iter().collect::<Vec<_>>();
    data[0] = encode(&invalid).pack();
    let mut outputs = claim.outputs().into_iter().collect::<Vec<_>>();
    outputs[0] = output(
        &s.state,
        storage + invalid.quotas[0].balances[0] as u64,
        Some(&s.state),
    );
    let altered = rebalance(
        &s,
        claim
            .as_advanced_builder()
            .set_outputs(outputs)
            .set_outputs_data(data)
            .build(),
    );
    reject(&s, &signed_at(&s, altered, 1));
}

#[test]
fn points_claim_leaves_organizer_declaration_out_of_testnet_balances() {
    exercise_assets(0, false, 300 * CKB);
}
#[test]
fn native_and_points_deposit_publish_and_claim_together() {
    exercise_assets(3 * CKB, false, 0);
}

// Keep the pre-existing VM run usable with just the Points and OmniLock
// fixtures. The offline release check always runs the xUDT case too.
#[test]
#[ignore = "requires official xUDT ELF; scripts/build-qa.sh --test includes this case"]
fn native_points_and_qaudt_deposit_publish_and_claim_together() {
    exercise_assets(3 * CKB, true, 0);
}
