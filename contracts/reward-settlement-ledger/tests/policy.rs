use ckboost_reward_settlement_ledger::{
    policy::{decode, occupied, period_key, script_args, transition, CKB, MAX_BYTES},
    Error,
};

// Fixed frontend-produced bytes, never a mocked Ledger/Record structure.
fn hex(input: &str) -> Vec<u8> {
    let value = input.trim().strip_prefix("0x").unwrap_or(input.trim());
    assert_eq!(value.len() % 2, 0);
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            let text = core::str::from_utf8(pair).unwrap();
            u8::from_str_radix(text, 16).unwrap()
        })
        .collect()
}
fn empty() -> Vec<u8> {
    hex(include_str!("fixtures/empty.hex"))
}
fn populated() -> Vec<u8> {
    hex(include_str!("fixtures/populated.hex"))
}
fn u16_at(bytes: &[u8], at: usize) -> usize {
    u16::from_le_bytes(bytes[at..at + 2].try_into().unwrap()) as usize
}
fn u32_at(bytes: &[u8], at: usize) -> usize {
    u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize
}

fn bodies(bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut offset = 88;
    (0..u32_at(bytes, 84))
        .map(|_| {
            let length = u32_at(bytes, offset);
            offset += 4;
            let body = bytes[offset..offset + length].to_vec();
            offset += length;
            body
        })
        .collect()
}
fn from_bodies(records: &[Vec<u8>]) -> Vec<u8> {
    let mut bytes = empty();
    bytes[76..84].copy_from_slice(&(records.len() as u64).to_le_bytes());
    bytes[84..88].copy_from_slice(&(records.len() as u32).to_le_bytes());
    for body in records {
        bytes.extend_from_slice(&(body.len() as u32).to_le_bytes());
        bytes.extend_from_slice(body);
    }
    bytes
}
fn prefix(count: usize) -> Vec<u8> {
    from_bodies(&bodies(&populated())[..count])
}

struct Layout {
    hashes: usize,
    times: usize,
    asset_kind: usize,
    amounts: usize,
    count: usize,
}
fn layout(body: &[u8]) -> Layout {
    let hashes = 2 + u16_at(body, 0);
    let times = hashes + 96;
    let asset_kind = times + 32;
    let script = asset_kind + 1;
    let amounts = script + 2 + u16_at(body, script);
    Layout {
        hashes,
        times,
        asset_kind,
        amounts,
        count: amounts + 48,
    }
}
struct PayoutLayout {
    rank: usize,
    lock_len: usize,
    lock: usize,
    amount: usize,
    storage: usize,
    index: usize,
}
fn payout_at(body: &[u8], index: usize) -> PayoutLayout {
    let mut rank = layout(body).count + 1;
    for _ in 0..index {
        rank += 1 + 2 + u16_at(body, rank + 1) + 16 + 8 + 4;
    }
    let lock_len = rank + 1;
    let lock = lock_len + 2;
    let amount = lock + u16_at(body, lock_len);
    PayoutLayout {
        rank,
        lock_len,
        lock,
        amount,
        storage: amount + 16,
        index: amount + 24,
    }
}
fn reject_mutation(record: usize, expected: Error, mutate: impl FnOnce(&mut Vec<u8>)) {
    let mut records = bodies(&populated());
    mutate(&mut records[record]);
    assert_eq!(decode(&from_bodies(&records)).unwrap_err(), expected);
}

#[test]
fn frontend_golden_preserves_all_assets_and_exact_wide_amounts() {
    let zero = empty();
    assert_eq!(zero.len(), 88);
    let first = decode(&zero).unwrap();
    assert_eq!(first.protocol, [0x11; 32]);
    assert_eq!(first.registry, [0x22; 32]);
    assert_eq!(first.revision, 0);
    assert!(first.records.is_empty());
    transition(None, &first, &first.protocol, &first.registry).unwrap();

    let bytes = populated();
    assert_eq!(bytes.len(), 1355);
    let ledger = decode(&bytes).unwrap();
    assert_eq!(ledger.revision, 3);
    assert_eq!(ledger.records.len(), 3);
    assert_eq!(
        ledger
            .records
            .iter()
            .map(|r| r.asset_kind)
            .collect::<Vec<_>>(),
        [0, 1, 2]
    );
    let ckb = &ledger.records[0];
    assert_eq!(ckb.period_id, b"period_ckb");
    assert_eq!(ckb.total, u128::from(110 * CKB));
    assert_eq!(ckb.awarded, u128::from(101 * CKB));
    assert_eq!(ckb.remainder, u128::from(9 * CKB));
    assert_eq!(ckb.payouts[0].amount, u128::from(100 * CKB));
    assert_eq!(ckb.payouts[0].storage_ckb, 0);
    assert_eq!(ckb.payouts[1].amount, u128::from(CKB));
    assert_eq!(ckb.payouts[1].storage_ckb, 62 * CKB);
    assert_eq!(ckb.payouts[1].rank, 3);
    let points = &ledger.records[1];
    assert_eq!(points.awarded, 70);
    assert_eq!(points.remainder, 30);
    assert_eq!(points.payouts[0].storage_ckb, 144 * CKB);
    assert_eq!(ledger.records[2].payouts[0].amount, 9_007_199_254_740_993);
    assert_eq!(ledger.records[2].payouts[0].storage_ckb, 120 * CKB);
}

#[test]
fn period_key_agrees_with_frontend_and_cannot_reset_on_config_change() {
    let bytes = populated();
    let ledger = decode(&bytes).unwrap();
    for line in include_str!("fixtures/period-keys.txt").lines() {
        let mut columns = line.split_whitespace();
        let id = columns.next().unwrap();
        let expected = hex(columns.next().unwrap());
        let actual = period_key(&ledger.protocol, &ledger.registry, id.as_bytes());
        assert_eq!(actual.as_slice(), expected);
        assert_ne!(
            actual,
            period_key(&[0xaa; 32], &ledger.registry, id.as_bytes())
        );
        assert_ne!(
            actual,
            period_key(&ledger.protocol, &[0xaa; 32], id.as_bytes())
        );
    }
    let record = &ledger.records[0];
    let mut records = bodies(&bytes);
    let config_at = layout(&records[0]).hashes;
    records[0][config_at] ^= 1;
    let modified = from_bodies(&records);
    let changed = decode(&modified).unwrap();
    assert_eq!(
        period_key(&ledger.protocol, &ledger.registry, record.period_id),
        period_key(
            &changed.protocol,
            &changed.registry,
            changed.records[0].period_id
        )
    );
    assert_eq!(
        transition(Some(&ledger), &changed, &ledger.protocol, &ledger.registry),
        Err(Error::Transition)
    );
}

#[test]
fn creation_requires_empty_zero_and_update_appends_exactly_one_record() {
    let snapshots = (0..=3).map(prefix).collect::<Vec<_>>();
    for count in 1..=3 {
        let before = decode(&snapshots[count - 1]).unwrap();
        let after = decode(&snapshots[count]).unwrap();
        transition(Some(&before), &after, &after.protocol, &after.registry).unwrap();
        assert_eq!(
            transition(None, &after, &after.protocol, &after.registry),
            Err(Error::Transition)
        );
        assert_eq!(
            transition(Some(&after), &after, &after.protocol, &after.registry),
            Err(Error::Transition)
        );
        assert_eq!(
            transition(Some(&after), &before, &after.protocol, &after.registry),
            Err(Error::Transition)
        );
    }
    let one = decode(&snapshots[1]).unwrap();
    let three = decode(&snapshots[3]).unwrap();
    assert_eq!(
        transition(Some(&one), &three, &one.protocol, &one.registry),
        Err(Error::Transition)
    );
    assert_eq!(
        transition(Some(&one), &three, &[0xaa; 32], &one.registry),
        Err(Error::Scope)
    );
    assert_eq!(
        transition(Some(&one), &three, &one.protocol, &[0xaa; 32]),
        Err(Error::Scope)
    );
}

#[test]
fn changing_previous_proofs_payments_or_order_cannot_hide_behind_an_append() {
    let old_bytes = prefix(2);
    let before = decode(&old_bytes).unwrap();
    for mode in 0..5 {
        let mut records = bodies(&populated());
        match mode {
            0 => {
                let at = layout(&records[0]).hashes;
                records[0][at] ^= 1;
            }
            1 => {
                let at = layout(&records[0]).hashes + 32;
                records[0][at] ^= 1;
            }
            2 => {
                let at = payout_at(&records[0], 0).index;
                records[0][at..at + 4].copy_from_slice(&8u32.to_le_bytes());
            }
            3 => records.swap(0, 1),
            _ => {
                let at = layout(&records[0]).amounts;
                records[0][at..at + 16].copy_from_slice(&u128::from(111 * CKB).to_le_bytes());
                records[0][at + 32..at + 48].copy_from_slice(&u128::from(10 * CKB).to_le_bytes());
            }
        }
        let bytes = from_bodies(&records);
        let after = decode(&bytes).unwrap();
        assert_eq!(
            transition(Some(&before), &after, &before.protocol, &before.registry),
            Err(Error::Transition)
        );
    }
    let mut other_scope = populated();
    other_scope[12] ^= 1;
    let after = decode(&other_scope).unwrap();
    assert_eq!(
        transition(Some(&before), &after, &before.protocol, &before.registry),
        Err(Error::Scope)
    );
}

#[test]
fn duplicated_stable_id_is_rejected_even_with_another_configuration_hash() {
    let mut records = bodies(&populated());
    let mut duplicate = records[0].clone();
    let at = layout(&duplicate).hashes;
    duplicate[at] ^= 1;
    records.push(duplicate);
    assert_eq!(
        decode(&from_bodies(&records)).unwrap_err(),
        Error::Transition
    );
}

#[test]
fn strict_lengths_versions_scripts_and_terminal_boundaries_are_required() {
    let bytes = populated();
    for length in [0, 7, 11, 87, 91, bytes.len() - 1] {
        assert!(decode(&bytes[..length]).is_err());
    }
    for offset in [0, 8] {
        let mut malformed = bytes.clone();
        malformed[offset] ^= 2;
        assert_eq!(decode(&malformed).unwrap_err(), Error::Encoding);
    }
    let mut trailing = bytes.clone();
    trailing.push(0);
    assert_eq!(decode(&trailing).unwrap_err(), Error::Encoding);
    let mut excessive = bytes.clone();
    excessive[88..92].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(decode(&excessive).is_err());
    let length = u32_at(&bytes, 88);
    for delta in [-1isize, 1] {
        let mut crossing = bytes.clone();
        crossing[88..92].copy_from_slice(&((length as isize + delta) as u32).to_le_bytes());
        assert!(decode(&crossing).is_err());
    }
    reject_mutation(0, Error::Bounds, |r| {
        r[..2].copy_from_slice(&81u16.to_le_bytes())
    });
    reject_mutation(0, Error::Encoding, |r| r[2] = b'/');
    reject_mutation(0, Error::Bounds, |r| {
        let at = payout_at(r, 0).lock_len;
        r[at..at + 2].copy_from_slice(&1025u16.to_le_bytes());
    });
    reject_mutation(0, Error::Script, |r| {
        let at = payout_at(r, 0).lock + 48;
        r[at] = 3;
    });
    reject_mutation(0, Error::Script, |r| {
        let at = payout_at(r, 0).lock + 4;
        r[at] = 17;
    });
}

#[test]
fn rank_wallet_and_output_index_uniqueness_are_consensus_checked() {
    reject_mutation(0, Error::Payout, |r| {
        let at = payout_at(r, 1).rank;
        r[at] = 1;
    });
    reject_mutation(0, Error::Payout, |r| {
        let at = payout_at(r, 1).rank;
        r[at] = 11;
    });
    reject_mutation(0, Error::Payout, |r| {
        let first = payout_at(r, 0);
        let second = payout_at(r, 1);
        let lock = r[first.lock..first.amount].to_vec();
        r[second.lock..second.amount].copy_from_slice(&lock);
    });
    reject_mutation(0, Error::Payout, |r| {
        let at = payout_at(r, 1).index;
        r[at..at + 4].copy_from_slice(&1u32.to_le_bytes());
    });
    reject_mutation(0, Error::Payout, |r| {
        let at = payout_at(r, 0).amount;
        r[at..at + 16].fill(0);
    });
    reject_mutation(0, Error::Bounds, |r| {
        let at = layout(r).count;
        r[at] = 11;
    });
}

#[test]
fn every_asset_requires_exact_final_storage_and_native_dust_subsidy() {
    for record in 0..3 {
        for increase in [false, true] {
            reject_mutation(record, Error::Capacity, |r| {
                let at = payout_at(r, if record == 0 { 1 } else { 0 }).storage;
                let before = u64::from_le_bytes(r[at..at + 8].try_into().unwrap());
                r[at..at + 8].copy_from_slice(
                    &(if increase { before + 1 } else { before - 1 }).to_le_bytes(),
                );
            });
        }
    }
    let bytes = populated();
    let ledger = decode(&bytes).unwrap();
    for record in &ledger.records {
        for payout in &record.payouts {
            let min = occupied(
                payout.lock,
                if record.asset_kind == 0 {
                    None
                } else {
                    Some(record.asset_script)
                },
                if record.asset_kind == 0 { 0 } else { 16 },
            )
            .unwrap();
            assert_eq!(
                min,
                match record.asset_kind {
                    0 => 63 * CKB,
                    1 => 144 * CKB,
                    _ => 120 * CKB,
                }
            );
        }
    }
    assert_eq!(
        occupied(ledger.records[0].payouts[0].lock, None, usize::MAX),
        Err(Error::Capacity)
    );
}

#[test]
fn anchors_amounts_and_zero_award_semantics_are_not_just_metadata() {
    reject_mutation(0, Error::Anchor, |r| {
        let at = layout(r).times + 16;
        r[at..at + 8].fill(0);
    });
    reject_mutation(0, Error::Anchor, |r| {
        let at = layout(r).times;
        r[at + 24..at + 32].copy_from_slice(&1_800_000_000_001u64.to_le_bytes());
    });
    reject_mutation(0, Error::Scope, |r| {
        let at = layout(r).hashes;
        r[at..at + 32].fill(0);
    });
    reject_mutation(0, Error::Amount, |r| {
        let at = layout(r).amounts;
        r[at..at + 16].fill(0);
    });
    reject_mutation(0, Error::Amount, |r| {
        let at = layout(r).amounts + 32;
        r[at..at + 16].fill(0);
    });
    reject_mutation(0, Error::Amount, |r| {
        let at = payout_at(r, 0).amount;
        r[at..at + 16].copy_from_slice(&(u128::from(u64::MAX) + 1).to_le_bytes());
    });
    reject_mutation(0, Error::Bounds, |r| {
        let at = layout(r).count;
        r[at] = 0;
    });
    let mut zero = bodies(&populated())[0].clone();
    let offsets = layout(&zero);
    let total = zero[offsets.amounts..offsets.amounts + 16].to_vec();
    zero[offsets.amounts + 16..offsets.amounts + 32].fill(0);
    zero[offsets.amounts + 32..offsets.amounts + 48].copy_from_slice(&total);
    zero[offsets.count] = 0;
    zero.truncate(offsets.count + 1);
    let encoded = from_bodies(&[zero]);
    let decoded = decode(&encoded).unwrap();
    assert_eq!(decoded.records[0].awarded, 0);
    assert_eq!(decoded.records[0].remainder, decoded.records[0].total);
    assert!(decoded.records[0].payouts.is_empty());
}

#[test]
fn full_u128_points_is_exact_and_overflow_rejects_instead_of_wrapping() {
    let mut records = bodies(&populated());
    let r = &mut records[1];
    let at = layout(r).amounts;
    r[at..at + 16].copy_from_slice(&u128::MAX.to_le_bytes());
    r[at + 16..at + 32].copy_from_slice(&u128::MAX.to_le_bytes());
    r[at + 32..at + 48].fill(0);
    let amount = payout_at(r, 0).amount;
    r[amount..amount + 16].copy_from_slice(&(u128::MAX - 30).to_le_bytes());
    let encoded = from_bodies(&records);
    let decoded = decode(&encoded).unwrap();
    assert_eq!(decoded.records[1].total, u128::MAX);
    let r = &mut records[1];
    let amount = payout_at(r, 0).amount;
    r[amount..amount + 16].copy_from_slice(&u128::MAX.to_le_bytes());
    assert_eq!(decode(&from_bodies(&records)).unwrap_err(), Error::Amount);
}

#[test]
fn scripts_accept_exact_hash_type_domain_and_reject_prefixes_or_noncanonical_lengths() {
    let bytes = populated();
    let ledger = decode(&bytes).unwrap();
    let lock = ledger.records[0].payouts[0].lock;
    assert_eq!(script_args(lock).unwrap().len(), 22);
    for hash_type in [0, 1, 2, 4] {
        let mut candidate = lock.to_vec();
        candidate[48] = hash_type;
        assert!(script_args(&candidate).is_ok());
    }
    let mut maximum = lock[..53].to_vec();
    maximum.resize(1024, 1);
    maximum[..4].copy_from_slice(&1024u32.to_le_bytes());
    maximum[49..53].copy_from_slice(&971u32.to_le_bytes());
    assert_eq!(script_args(&maximum).unwrap().len(), 971);
    let mut too_large = maximum.clone();
    too_large.push(1);
    too_large[..4].copy_from_slice(&1025u32.to_le_bytes());
    too_large[49..53].copy_from_slice(&972u32.to_le_bytes());
    assert_eq!(script_args(&too_large), Err(Error::Script));
    assert_eq!(script_args(&lock[..32]), Err(Error::Script));
    let mut trailing = lock.to_vec();
    trailing.push(0);
    assert_eq!(script_args(&trailing), Err(Error::Script));
    reject_mutation(0, Error::Script, |r| {
        let at = layout(r).asset_kind;
        r[at] = 1;
    });
    reject_mutation(1, Error::Script, |r| {
        let at = layout(r).asset_kind;
        r[at] = 0;
    });
    reject_mutation(0, Error::Script, |r| {
        let at = layout(r).asset_kind;
        r[at] = 3;
    });
}

#[test]
fn revision_count_and_total_size_are_bounded_before_untrusted_allocations() {
    let mut bad = empty();
    bad[76..84].copy_from_slice(&1u64.to_le_bytes());
    assert_eq!(decode(&bad).unwrap_err(), Error::Transition);
    bad = empty();
    bad[84..88].copy_from_slice(&129u32.to_le_bytes());
    assert_eq!(decode(&bad).unwrap_err(), Error::Bounds);
    assert_eq!(decode(&vec![0; MAX_BYTES + 1]).unwrap_err(), Error::Bounds);

    let raw = bodies(&populated())[0].clone();
    let at = layout(&raw).count;
    let mut zero = raw[..at + 1].to_vec();
    let amounts = layout(&zero).amounts;
    let total = zero[amounts..amounts + 16].to_vec();
    zero[amounts + 16..amounts + 32].fill(0);
    zero[amounts + 32..amounts + 48].copy_from_slice(&total);
    zero[at] = 0;
    let original_id_end = 2 + u16_at(&zero, 0);
    let records = (0..128)
        .map(|index| {
            let id = format!("p_{index}");
            let mut body = (id.len() as u16).to_le_bytes().to_vec();
            body.extend_from_slice(id.as_bytes());
            body.extend_from_slice(&zero[original_id_end..]);
            body
        })
        .collect::<Vec<_>>();
    let maximum = from_bodies(&records);
    assert_eq!(decode(&maximum).unwrap().records.len(), 128);
}
