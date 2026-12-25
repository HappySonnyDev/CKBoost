use crate::{
    codec::{self, State},
    hash,
    policy::{self, Action, Authority},
    scope, Error, Hash, QA_PROTOCOL,
};
use alloc::vec::Vec;
use ckb_std::{
    ckb_constants::Source,
    ckb_types::{
        packed::{CellOutput, Script},
        prelude::*,
    },
    error::SysError,
    high_level::{
        load_cell, load_cell_data, load_cell_type_hash, load_input, load_script, load_script_hash,
    },
    syscalls,
};
const CKB: u64 = 100_000_000;
impl From<SysError> for Error {
    fn from(_: SysError) -> Self {
        Error::Syscall
    }
}
struct Cell {
    output: CellOutput,
    data: Vec<u8>,
}
fn capacity(c: &Cell) -> u64 {
    c.output.capacity().unpack()
}
fn typ(c: &Cell) -> Option<Script> {
    c.output.type_().to_opt()
}
fn lock(c: &Cell) -> Script {
    c.output.lock()
}
fn data(index: usize, source: Source) -> Result<Vec<u8>, Error> {
    let n = match syscalls::load_cell_data(&mut [], 0, index, source) {
        Ok(n) | Err(SysError::LengthNotEnough(n)) => n,
        Err(e) => return Err(e.into()),
    };
    if n > codec::MAX_BYTES {
        return Err(Error::Bounds);
    }
    Ok(load_cell_data(index, source)?)
}
fn cells(source: Source) -> Result<Vec<Cell>, Error> {
    let mut out = Vec::new();
    for i in 0..=100 {
        match load_cell(i, source) {
            Ok(output) => {
                if i == 100 {
                    return Err(Error::Bounds);
                }
                out.push(Cell {
                    output,
                    data: data(i, source)?,
                })
            }
            Err(SysError::IndexOutOfBound) => return Ok(out),
            Err(e) => return Err(e.into()),
        }
    }
    Err(Error::Bounds)
}
fn dependency(wanted: &Hash) -> Result<Cell, Error> {
    let mut found = None;
    for source in [Source::Input, Source::CellDep] {
        for i in 0..=128 {
            match load_cell_type_hash(i, source) {
                Ok(Some(value)) if value == *wanted => {
                    if source == Source::Input || found.is_some() {
                        return Err(Error::Scope);
                    }
                    found = Some(Cell {
                        output: load_cell(i, source)?,
                        data: data(i, source)?,
                    });
                }
                Ok(_) => {}
                Err(SysError::IndexOutOfBound) => break,
                Err(e) => return Err(e.into()),
            }
            if i == 128 {
                return Err(Error::Bounds);
            }
        }
    }
    found.ok_or(Error::Scope)
}
fn occupied(script: &Script, len: usize) -> Result<u64, Error> {
    let args = script.args().raw_data().len();
    (74usize
        .checked_add(2 * args)
        .and_then(|n| n.checked_add(len))
        .ok_or(Error::Capacity)? as u64)
        .checked_mul(CKB)
        .ok_or(Error::Capacity)
}
fn add(a: &mut u128, b: u128) -> Result<(), Error> {
    *a = a.checked_add(b).ok_or(Error::Amount)?;
    Ok(())
}
fn signed_profit_lock(script: &Script) -> bool {
    // QA's reviewed OmniLock, EVM personal-sign identity, with every optional
    // mode (including anyone-can-pay) disabled. Generic locks must net-spend CKB.
    let code: [u8; 32] = [
        0xf3, 0x29, 0xef, 0xfd, 0x1c, 0x47, 0x5a, 0x29, 0x78, 0x45, 0x3c, 0x86, 0x00, 0xe1, 0xea,
        0xf0, 0xbc, 0x20, 0x87, 0xee, 0x09, 0x3c, 0x3e, 0xe6, 0x4c, 0xc9, 0x6e, 0xc6, 0x84, 0x77,
        0x52, 0xcb,
    ];
    let args = script.args().raw_data();
    script.code_hash().as_slice() == code
        && script.hash_type().as_slice() == [1]
        && args.len() == 22
        && args[0] == 0x12
        && args[21] == 0
}
fn token_index(c: &Cell, state: &State) -> Result<usize, Error> {
    let t = typ(c).ok_or(Error::Asset)?;
    state
        .assets
        .iter()
        .position(|a| a.as_slice() == t.as_slice())
        .filter(|i| *i > 0)
        .ok_or(Error::Asset)
}
fn amount(c: &Cell) -> Result<u128, Error> {
    if c.data.len() != 16 {
        return Err(Error::Asset);
    }
    Ok(u128::from_le_bytes(
        c.data.as_slice().try_into().map_err(|_| Error::Asset)?,
    ))
}
fn eligible(
    state: &State,
    campaign: &scope::Campaign,
    p: &scope::Protocol<'_>,
) -> Result<(), Error> {
    // Read each dependency once; a per-winner syscall scan scales poorly for
    // legitimate 64-winner conclusions. Only current QA User identities qualify.
    let mut users: Vec<(Hash, Vec<u8>)> = Vec::new();
    for i in 0..=128 {
        let c = match load_cell(i, Source::CellDep) {
            Ok(c) => c,
            Err(SysError::IndexOutOfBound) => break,
            Err(e) => return Err(e.into()),
        };
        if let Some(t) = c.type_().to_opt() {
            if t.code_hash().as_slice() == p.user_code && t.hash_type().as_slice() == [1] {
                let (id, key) = scope::connection(codec::script_args(t.as_slice())?)?;
                if key == QA_PROTOCOL {
                    if users.iter().any(|(old, _)| *old == id) {
                        return Err(Error::Recipient);
                    }
                    users.push((id, c.lock().as_slice().to_vec()));
                }
            }
        }
        if i == 128 {
            return Err(Error::Bounds);
        }
    }
    for award in &state.awards {
        if !campaign
            .quests
            .iter()
            .any(|(id, accepted)| *id == award.quest && accepted.contains(&award.user))
            || !users
                .iter()
                .any(|(id, lock)| *id == award.user && *lock == award.lock)
        {
            return Err(Error::Recipient);
        }
    }
    Ok(())
}
pub fn validate() -> Result<(), Error> {
    let script = load_script()?;
    let args = script.args().raw_data();
    if args.len() != 96 || args[32..64] != QA_PROTOCOL || script.hash_type().as_slice() != [4] {
        return Err(Error::Scope);
    }
    let campaign_hash: Hash = args[64..96].try_into().map_err(|_| Error::Scope)?;
    let own = load_script_hash()?;
    let inputs = cells(Source::Input)?;
    let outputs = cells(Source::Output)?;
    let matching = |cells: &[Cell]| {
        cells
            .iter()
            .enumerate()
            .filter_map(|(i, c)| typ(c).filter(|t| hash(t.as_slice()) == own).map(|_| i))
            .collect::<Vec<_>>()
    };
    let ins = matching(&inputs);
    let outs = matching(&outputs);
    if ins.len() > 1 || outs.len() != 1 {
        return Err(Error::CellCount);
    }
    let oi = outs[0];
    let out = &outputs[oi];
    if lock(out) != script || typ(out) != Some(script.clone()) {
        return Err(Error::Scope);
    }
    let after = codec::decode(&out.data)?;
    let before = if let Some(i) = ins.first() {
        let c = &inputs[*i];
        if lock(c) != script || typ(c) != Some(script.clone()) {
            return Err(Error::Scope);
        }
        Some(codec::decode(&c.data)?)
    } else {
        let first = load_input(0, Source::Input)?;
        let mut seed = first.as_slice().to_vec();
        seed.extend((oi as u64).to_le_bytes());
        if hash(&seed) != args[..32] {
            return Err(Error::TypeId);
        }
        None
    };
    let protocol_cell = dependency(&QA_PROTOCOL)?;
    let protocol = scope::protocol(&protocol_cell.data)?;
    let campaign_cell = dependency(&campaign_hash)?;
    let campaign_type = typ(&campaign_cell).ok_or(Error::Scope)?;
    let campaign = scope::campaign(
        campaign_type.as_slice(),
        lock(&campaign_cell).as_slice(),
        &campaign_cell.data,
        &protocol,
    )?;
    let actor = inputs
        .iter()
        .find(|c| lock(c) != script && typ(c).is_none() && c.data.is_empty())
        .map(lock)
        .ok_or(Error::Permission)?;
    let actor_hash = hash(actor.as_slice());
    let action = policy::transition_with_reviewers(
        before.as_ref(),
        &after,
        &Authority {
            actor: actor_hash,
            admin: protocol.admins.contains(&actor_hash),
            organizer: protocol.organizers.contains(&actor_hash),
            campaign_owner: campaign.owner,
        },
        campaign.reviewers.as_deref(),
    )?;
    if action == Action::Initialize {
        scope::validate_state_assets(&after, &protocol)?;
        if after
            .quotas
            .iter()
            .any(|q| !campaign.quests.iter().any(|(id, _)| *id == q.quest))
        {
            return Err(Error::Scope);
        }
    }
    if action == Action::Conclude {
        eligible(&after, &campaign, &protocol)?;
    }
    let old_totals = match before.as_ref() {
        Some(s) => codec::totals(s)?,
        None => alloc::vec![0;after.assets.len()],
    };
    let new_totals = codec::totals(&after)?;
    // Previously funded assets remain redeemable after delisting; only new funds
    // require the current allowlist. Deleted empty legacy quests cannot trap a refund.
    if action == Action::Deposit {
        for (i, a) in after.assets.iter().enumerate() {
            if new_totals[i] > old_totals[i] {
                scope::validate_asset(a, &protocol)?;
            }
        }
        if let Some(b) = &before {
            for (old, new) in b.quotas.iter().zip(&after.quotas) {
                if old != new && !campaign.quests.iter().any(|(id, _)| *id == new.quest) {
                    return Err(Error::Scope);
                }
            }
        }
    }
    let base = match ins.first() {
        Some(i) => capacity(&inputs[*i])
            .checked_sub(old_totals[0] as u64)
            .ok_or(Error::Capacity)?,
        None => 0,
    };
    let needed = core::cmp::max(base, occupied(&script, out.data.len())?)
        .checked_add(new_totals[0] as u64)
        .ok_or(Error::Capacity)?;
    if capacity(out) != needed {
        return Err(Error::Capacity);
    }
    let mut escrow_in = alloc::vec![0u128;after.assets.len()];
    let mut escrow_out = escrow_in.clone();
    let mut actor_in = escrow_in.clone();
    let mut actor_out = escrow_in.clone();
    let mut owner_out = escrow_in.clone();
    let mut owner_capacity = 0u128;
    let mut token_cap_in = alloc::vec![0u64;after.assets.len()];
    let mut token_cap_out = token_cap_in.clone();
    let mut slots_in = alloc::vec![0u8;after.assets.len()];
    let mut slots_out = slots_in.clone();
    let (mut total_in, mut total_out) = (0u128, 0u128);
    for (i, c) in inputs.iter().enumerate() {
        add(&mut total_in, capacity(c) as u128)?;
        if Some(&i) == ins.first() {
            continue;
        }
        if lock(c) == script {
            let asset = token_index(c, &after)?;
            slots_in[asset] += 1;
            if slots_in[asset] != 1 {
                return Err(Error::CellCount);
            }
            token_cap_in[asset] = capacity(c);
            add(&mut escrow_in[asset], amount(c)?)?;
        } else {
            if lock(c) != actor {
                return Err(Error::Permission);
            }
            if typ(c).is_none() {
                if !c.data.is_empty() {
                    return Err(Error::Asset);
                }
            } else {
                let a = token_index(c, &after)?;
                add(&mut actor_in[a], amount(c)?)?;
            }
        }
    }
    for (i, c) in outputs.iter().enumerate() {
        add(&mut total_out, capacity(c) as u128)?;
        if i == oi {
            continue;
        }
        if lock(c) == script {
            let a = token_index(c, &after)?;
            slots_out[a] += 1;
            if slots_out[a] != 1 {
                return Err(Error::CellCount);
            }
            token_cap_out[a] = capacity(c);
            add(&mut escrow_out[a], amount(c)?)?;
            continue;
        }
        let to_actor = lock(c) == actor;
        let to_owner = action == Action::Reclaim && hash(lock(c).as_slice()) == after.owner;
        if !to_actor && !to_owner {
            return Err(Error::Recipient);
        }
        if typ(c).is_none() {
            if !c.data.is_empty() {
                return Err(Error::Asset);
            }
        } else {
            let a = token_index(c, &after)?;
            if to_actor {
                add(&mut actor_out[a], amount(c)?)?
            } else {
                add(&mut owner_out[a], amount(c)?)?
            }
        }
        if !to_actor && to_owner {
            add(&mut owner_capacity, capacity(c) as u128)?;
        }
    }
    let fee = total_in.checked_sub(total_out).ok_or(Error::Amount)?;
    if fee == 0 || fee > CKB as u128 {
        return Err(Error::Amount);
    }
    let actor_capacity_in = inputs
        .iter()
        .filter(|c| lock(c) == actor)
        .map(|c| capacity(c) as u128)
        .sum::<u128>();
    let actor_capacity_out = outputs
        .iter()
        .filter(|c| lock(c) == actor)
        .map(|c| capacity(c) as u128)
        .sum::<u128>();
    if actor_capacity_in <= actor_capacity_out && !signed_profit_lock(&actor) {
        return Err(Error::Permission);
    }
    for i in 1..after.assets.len() {
        if escrow_in[i] != old_totals[i] || escrow_out[i] != new_totals[i] {
            return Err(Error::Amount);
        }
        // Token storage is separate from prizes. Keep its exact capacity even when
        // the amount reaches zero, so a claimant cannot drain the funder's storage.
        if slots_in[i] == 1 {
            if slots_out[i] != 1 || token_cap_out[i] != token_cap_in[i] {
                return Err(Error::Capacity);
            }
        } else if slots_out[i] != (new_totals[i] > 0) as u8 {
            return Err(Error::Capacity);
        }
        if action == Action::Reclaim && actor_hash != after.owner {
            if owner_out[i]
                != old_totals[i]
                    .checked_sub(new_totals[i])
                    .ok_or(Error::Amount)?
                || actor_in[i] != actor_out[i]
            {
                return Err(Error::Amount);
            }
        } else if actor_in[i].checked_add(escrow_in[i]).ok_or(Error::Amount)?
            != actor_out[i]
                .checked_add(escrow_out[i])
                .ok_or(Error::Amount)?
            || owner_out[i] != 0
        {
            return Err(Error::Amount);
        }
    }
    if action == Action::Reclaim
        && actor_hash != after.owner
        && owner_capacity
            < old_totals[0]
                .checked_sub(new_totals[0])
                .ok_or(Error::Amount)?
    {
        return Err(Error::Amount);
    }
    Ok(())
}
