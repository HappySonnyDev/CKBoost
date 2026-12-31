//! One canonical state is a TYPE and its identical LOCK. Output allocation
//! checks execute in its TYPE invocation, not in recipients' output locks.
use crate::{
    policy::{self, Hash, Record, MAX_BYTES},
    protocol, Error, EXPECTED_TYPE_ID,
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
        load_cell, load_cell_data, load_cell_type_hash, load_header, load_input, load_script,
        load_script_hash,
    },
    syscalls,
};
impl From<SysError> for Error {
    fn from(_: SysError) -> Self {
        Error::Syscall
    }
}
struct Cell {
    output: CellOutput,
    data: Vec<u8>,
}
fn capacity(cell: &Cell) -> u64 {
    cell.output.capacity().unpack()
}
fn lock(cell: &Cell) -> Script {
    cell.output.lock()
}
fn typ(cell: &Cell) -> Option<Script> {
    cell.output.type_().to_opt()
}
fn bounded_data(i: usize, source: Source) -> Result<Vec<u8>, Error> {
    let n = match syscalls::load_cell_data(&mut [], 0, i, source) {
        Ok(n) | Err(SysError::LengthNotEnough(n)) => n,
        Err(e) => return Err(e.into()),
    };
    if n > MAX_BYTES {
        return Err(Error::Bounds);
    }
    Ok(load_cell_data(i, source)?)
}
fn cells(source: Source) -> Result<Vec<Cell>, Error> {
    let mut result = Vec::new();
    for i in 0..=100 {
        match load_cell(i, source) {
            Ok(output) => {
                if i == 100 {
                    return Err(Error::Bounds);
                }
                result.push(Cell {
                    output,
                    data: bounded_data(i, source)?,
                });
            }
            Err(SysError::IndexOutOfBound) => return Ok(result),
            Err(e) => return Err(e.into()),
        }
    }
    Err(Error::Bounds)
}
fn script_hash(script: &Script) -> Hash {
    policy::hash(script.as_slice())
}
fn canonical_scope(
    protocol_hash: &Hash,
    registry_hash: &Hash,
) -> Result<(Vec<u8>, Vec<u8>), Error> {
    let (mut protocol, mut registry) = (None, None);
    // Inputs never grant authority to new OUTPUT state. This financial operation
    // is deliberately isolated from simultaneous Protocol/Registry updates.
    for source in [Source::Input, Source::CellDep] {
        for i in 0..=128 {
            match load_cell_type_hash(i, source) {
                Ok(Some(h)) if h == *protocol_hash || h == *registry_hash => {
                    if source == Source::Input {
                        return Err(Error::Scope);
                    }
                    let cell = load_cell(i, source)?;
                    let bytes = bounded_data(i, source)?;
                    if h == *protocol_hash {
                        if protocol.is_some() {
                            return Err(Error::Scope);
                        }
                        protocol = Some(bytes);
                    } else {
                        if registry.is_some() || cell.type_().to_opt() != Some(cell.lock()) {
                            return Err(Error::Scope);
                        }
                        registry = Some(bytes);
                    }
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
    Ok((protocol.ok_or(Error::Scope)?, registry.ok_or(Error::Scope)?))
}
fn authorization(
    inputs: &[Cell],
    outputs: &[Cell],
    state: &Script,
    admins: &[Hash],
    asset: Option<&[u8]>,
) -> Result<Script, Error> {
    let plain = inputs
        .iter()
        .find(|cell| {
            typ(cell).is_none()
                && cell.data.is_empty()
                && admins.contains(&script_hash(&lock(cell)))
        })
        .ok_or(Error::Unauthorized)?;
    let actor = lock(plain);
    let (mut incoming, mut outgoing) = (0u128, 0u128);
    for cell in inputs {
        if typ(cell) == Some(state.clone()) {
            continue;
        }
        if lock(cell) != actor {
            return Err(Error::Unauthorized);
        }
        match typ(cell) {
            None if cell.data.is_empty() => {}
            Some(t) if asset == Some(t.as_slice()) && cell.data.len() == 16 => {}
            _ => return Err(Error::Payout),
        }
        incoming = incoming
            .checked_add(u128::from(capacity(cell)))
            .ok_or(Error::Amount)?;
    }
    for cell in outputs {
        if lock(cell) == actor {
            outgoing = outgoing
                .checked_add(u128::from(capacity(cell)))
                .ok_or(Error::Amount)?;
        }
    }
    if incoming <= outgoing {
        return Err(Error::Unauthorized);
    }
    Ok(actor)
}
fn amount(cell: &Cell, asset: &[u8]) -> Result<u128, Error> {
    match typ(cell) {
        Some(t) if t.as_slice() == asset => {
            if cell.data.len() != 16 {
                return Err(Error::Amount);
            }
            Ok(u128::from_le_bytes(
                cell.data.as_slice().try_into().map_err(|_| Error::Amount)?,
            ))
        }
        _ => Ok(0),
    }
}
fn total_asset(cells: &[Cell], asset: &[u8]) -> Result<u128, Error> {
    cells.iter().try_fold(0u128, |n, c| {
        n.checked_add(amount(c, asset)?).ok_or(Error::Amount)
    })
}
fn anchor(record: &Record<'_>) -> Result<(), Error> {
    let mut found = false;
    for i in 0..=128 {
        match load_header(i, Source::HeaderDep) {
            Ok(header) => {
                let h = policy::hash(header.as_slice());
                if h == record.anchor_hash {
                    if found {
                        return Err(Error::Anchor);
                    }
                    let number: u64 = header.raw().number().unpack();
                    let time: u64 = header.raw().timestamp().unpack();
                    if number != record.anchor_height || time != record.anchor_time_ms {
                        return Err(Error::Anchor);
                    }
                    found = true;
                }
            }
            Err(SysError::IndexOutOfBound) => break,
            Err(e) => return Err(e.into()),
        }
        if i == 128 {
            return Err(Error::Bounds);
        }
    }
    if found {
        Ok(())
    } else {
        Err(Error::Anchor)
    }
}
fn payout(
    record: &Record<'_>,
    inputs: &[Cell],
    outputs: &[Cell],
    state_index: usize,
    actor: &Script,
    protocol: &protocol::Protocol<'_>,
    protocol_hash: &Hash,
) -> Result<(), Error> {
    anchor(record)?;
    let asset = record.asset_script;
    if record.asset_kind == 1 {
        let script = Script::from_slice(asset).map_err(|_| Error::Script)?;
        if script.code_hash().as_slice() != protocol.points_code
            || script.hash_type().as_slice() != [1]
            || script.args().raw_data().as_ref() != protocol_hash
        {
            return Err(Error::Scope);
        }
    } else if record.asset_kind == 2 {
        if !protocol.accepted.contains(&asset) {
            return Err(Error::Scope);
        }
        // Points are minted only via kind 1, never hidden as a transfer asset.
        let script = Script::from_slice(asset).map_err(|_| Error::Script)?;
        if script.code_hash().as_slice() == protocol.points_code
            && script.hash_type().as_slice() == [1]
            && script.args().raw_data().as_ref() == protocol_hash
        {
            return Err(Error::Scope);
        }
    }
    for entry in &record.payouts {
        let index = entry.output_index as usize;
        if index == state_index {
            return Err(Error::Payout);
        }
        let output = outputs.get(index).ok_or(Error::Payout)?;
        if lock(output).as_slice() != entry.lock {
            return Err(Error::Payout);
        }
        let cap = if record.asset_kind == 0 {
            u64::try_from(entry.amount)
                .map_err(|_| Error::Amount)?
                .checked_add(entry.storage_ckb)
                .ok_or(Error::Amount)?
        } else {
            entry.storage_ckb
        };
        if capacity(output) != cap {
            return Err(Error::Capacity);
        }
        if record.asset_kind == 0 {
            if typ(output).is_some() || !output.data.is_empty() {
                return Err(Error::Payout);
            }
        } else if typ(output).as_ref().map(|t| t.as_slice()) != Some(asset)
            || amount(output, asset)? != entry.amount
        {
            return Err(Error::Payout);
        }
    }
    // Every other output is this one Admin's exact native or UDT change. No
    // arbitrary payout, token mint, unrelated state, funding pool or burn branch.
    for (i, cell) in outputs.iter().enumerate() {
        if i == state_index || record.payouts.iter().any(|p| p.output_index as usize == i) {
            continue;
        }
        if lock(cell) != *actor {
            return Err(Error::Payout);
        }
        match typ(cell) {
            None if cell.data.is_empty() => {}
            Some(t) if record.asset_kind == 2 && t.as_slice() == asset && cell.data.len() == 16 => {
            }
            _ => return Err(Error::Payout),
        }
    }
    if record.asset_kind == 1 {
        if inputs
            .iter()
            .any(|c| typ(c).as_ref().map(|t| t.as_slice()) == Some(asset))
            || total_asset(outputs, asset)? != record.awarded
        {
            return Err(Error::Amount);
        }
    }
    if record.asset_kind == 2 && total_asset(inputs, asset)? != total_asset(outputs, asset)? {
        return Err(Error::Amount);
    }
    Ok(())
}
pub fn validate() -> Result<(), Error> {
    let script = load_script()?;
    let args = script.args().raw_data();
    if args.len() != 96 {
        return Err(Error::Scope);
    }
    let expected = EXPECTED_TYPE_ID.ok_or(Error::TypeId)?;
    if args[..32] != expected {
        return Err(Error::TypeId);
    }
    let protocol_hash: Hash = args[32..64].try_into().map_err(|_| Error::Scope)?;
    let registry_hash: Hash = args[64..96].try_into().map_err(|_| Error::Scope)?;
    if protocol_hash == [0; 32] || registry_hash == [0; 32] || protocol_hash == registry_hash {
        return Err(Error::Scope);
    }
    let own_hash = load_script_hash()?;
    let inputs = cells(Source::Input)?;
    let outputs = cells(Source::Output)?;
    let matching = |cells: &[Cell]| {
        cells
            .iter()
            .enumerate()
            .filter_map(|(i, c)| typ(c).filter(|t| script_hash(t) == own_hash).map(|_| i))
            .collect::<Vec<_>>()
    };
    let ins = matching(&inputs);
    let outs = matching(&outputs);
    if ins.len() > 1 || outs.len() != 1 {
        return Err(Error::CellCount);
    }
    let out_index = outs[0];
    let output = &outputs[out_index];
    if typ(output) != Some(script.clone()) || lock(output) != script {
        return Err(Error::Script);
    }
    let after = policy::decode(&output.data)?;
    let before = if let Some(&i) = ins.first() {
        let input = &inputs[i];
        if typ(input) != Some(script.clone()) || lock(input) != script {
            return Err(Error::Script);
        }
        if capacity(output) < capacity(input) {
            return Err(Error::Capacity);
        }
        Some(policy::decode(&input.data)?)
    } else {
        let first = load_input(0, Source::Input)?;
        let mut seed = first.as_slice().to_vec();
        seed.extend((out_index as u64).to_le_bytes());
        if policy::hash(&seed) != expected {
            return Err(Error::TypeId);
        }
        None
    };
    policy::transition(before.as_ref(), &after, &protocol_hash, &registry_hash)?;
    let (protocol_bytes, registry_bytes) = canonical_scope(&protocol_hash, &registry_hash)?;
    let protocol = protocol::decode(&protocol_bytes)?;
    let registry = ckboost_admin_registry::registry_policy::decode_registry(&registry_bytes)
        .map_err(|_| Error::Scope)?;
    if registry.protocol_hash != protocol_hash {
        return Err(Error::Scope);
    }
    let min = policy::occupied(
        script.as_slice(),
        Some(script.as_slice()),
        output.data.len(),
    )?;
    if capacity(output) < min {
        return Err(Error::Capacity);
    }
    let record = after.records.last().filter(|_| before.is_some());
    let asset = record.filter(|r| r.asset_kind == 2).map(|r| r.asset_script);
    let actor = authorization(&inputs, &outputs, &script, &protocol.admins, asset)?;
    if let Some(record) = record {
        payout(
            record,
            &inputs,
            &outputs,
            out_index,
            &actor,
            &protocol,
            &protocol_hash,
        )?;
    } else {
        for (i, c) in outputs.iter().enumerate() {
            if i != out_index && (lock(c) != actor || typ(c).is_some() || !c.data.is_empty()) {
                return Err(Error::Payout);
            }
        }
    }
    // State itself is the only typed cell except the one selected reward UDT.
    // Authorization above rejects all unrelated input states, including outputs
    // of other contracts used as an alternate Admin proof.
    Ok(())
}
