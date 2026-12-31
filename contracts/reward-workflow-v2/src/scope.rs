//! Read the unchanged legacy schema without regenerating shared bindings.
use crate::{
    codec::{script_args, State},
    Error, Hash, QA_PROTOCOL,
};
use alloc::vec::Vec;
pub fn n(bytes: &[u8], at: usize) -> Result<usize, Error> {
    Ok(u32::from_le_bytes(
        bytes
            .get(at..at + 4)
            .ok_or(Error::Encoding)?
            .try_into()
            .map_err(|_| Error::Encoding)?,
    ) as usize)
}
pub fn fields(bytes: &[u8], count: usize) -> Result<Vec<&[u8]>, Error> {
    let header = (count + 1).checked_mul(4).ok_or(Error::Bounds)?;
    if bytes.len() < header || n(bytes, 0)? != bytes.len() || count > 0 && n(bytes, 4)? != header {
        return Err(Error::Encoding);
    }
    let mut out = Vec::new();
    for i in 0..count {
        let start = n(bytes, (i + 1) * 4)?;
        let end = if i + 1 == count {
            bytes.len()
        } else {
            n(bytes, (i + 2) * 4)?
        };
        if start < header || end < start || end > bytes.len() {
            return Err(Error::Encoding);
        }
        out.push(&bytes[start..end])
    }
    Ok(out)
}
pub fn dynamic(bytes: &[u8]) -> Result<Vec<&[u8]>, Error> {
    if bytes.len() == 4 && n(bytes, 0)? == 4 {
        return Ok(Vec::new());
    }
    let header = n(bytes, 4)?;
    if header < 8 || header % 4 != 0 || header > bytes.len() {
        return Err(Error::Encoding);
    }
    fields(bytes, header / 4 - 1)
}
pub fn hashes(bytes: &[u8]) -> Result<Vec<Hash>, Error> {
    let count = n(bytes, 0)?;
    if count > 4096 || count.checked_mul(32).and_then(|n| n.checked_add(4)) != Some(bytes.len()) {
        return Err(Error::Encoding);
    }
    bytes[4..]
        .chunks_exact(32)
        .map(|b| b.try_into().map_err(|_| Error::Encoding))
        .collect()
}
pub fn connection(bytes: &[u8]) -> Result<(Hash, Hash), Error> {
    let p = fields(bytes, 2)?;
    Ok((
        p[0].try_into().map_err(|_| Error::Scope)?,
        p[1].try_into().map_err(|_| Error::Scope)?,
    ))
}
pub struct Protocol<'a> {
    pub admins: Vec<Hash>,
    pub organizers: Vec<Hash>,
    pub approved: Vec<Hash>,
    pub campaign_code: Hash,
    pub lock_code: Hash,
    pub user_code: Hash,
    pub points_code: Hash,
    pub accepted: Vec<&'a [u8]>,
}
pub fn protocol(bytes: &[u8]) -> Result<Protocol<'_>, Error> {
    let admins =
        ckboost_admin_registry::protocol::protocol_admins(bytes).map_err(|_| Error::Scope)?;
    let p = fields(bytes, 6)?;
    let config = fields(p[5], 5)?;
    let codes = fields(config[1], 10)?;
    let organizers = dynamic(p[3])?
        .iter()
        .map(|b| fields(b, 6).and_then(|f| f[0].try_into().map_err(|_| Error::Encoding)))
        .collect::<Result<Vec<Hash>, _>>()?;
    Ok(Protocol {
        admins,
        organizers,
        approved: hashes(p[0])?,
        campaign_code: codes[2].try_into().map_err(|_| Error::Scope)?,
        lock_code: codes[1].try_into().map_err(|_| Error::Scope)?,
        user_code: codes[4].try_into().map_err(|_| Error::Scope)?,
        points_code: codes[5].try_into().map_err(|_| Error::Scope)?,
        accepted: dynamic(codes[8])?,
    })
}
pub struct Campaign {
    pub reviewers: Option<Vec<ckboost_reviewer_access::Reviewer>>,
    pub id: Hash,
    pub owner: Hash,
    pub quests: Vec<(u32, Vec<Hash>)>,
}
pub fn campaign(typ: &[u8], lock: &[u8], data: &[u8], p: &Protocol<'_>) -> Result<Campaign, Error> {
    if typ.get(16..48) != Some(p.campaign_code.as_slice())
        || typ.get(48) != Some(&1)
        || lock.get(16..48) != Some(p.lock_code.as_slice())
        || lock.get(48) != Some(&1)
    {
        return Err(Error::Scope);
    }
    let (id, key) = connection(script_args(typ)?)?;
    let (owner, lock_key) = connection(script_args(lock)?)?;
    if key != QA_PROTOCOL || lock_key != QA_PROTOCOL || !p.approved.contains(&id) {
        return Err(Error::Scope);
    }
    let f = fields(data, 11)?;
    if f[7].len() != 1 || f[7][0] > 5 {
        return Err(Error::Encoding);
    }
    let mut quests = Vec::new();
    for raw in dynamic(f[8])? {
        let q = fields(raw, 9)?;
        if q[0].len() != 4
            || q[4].len() != 8
            || q[5].len() != 1
            || q[7].len() != 16
            || q[8].len() != 4
        {
            return Err(Error::Encoding);
        }
        let id = u32::from_le_bytes(q[0].try_into().map_err(|_| Error::Encoding)?);
        if quests.iter().any(|(old, _)| *old == id) {
            return Err(Error::Scope);
        }
        quests.push((id, hashes(q[3])?));
    }
    let reviewers=ckboost_reviewer_access::decode(&hashes(f[1])?).map_err(|_|Error::Encoding)?;
    Ok(Campaign { id, owner, quests, reviewers })
}
pub fn validate_asset(a: &[u8], p: &Protocol<'_>) -> Result<(), Error> {
    if a.is_empty() {
        return Ok(());
    }
    let args = script_args(a)?;
    let points = a[16..48] == p.points_code && a[48] == 1 && args == QA_PROTOCOL;
    if !points && !p.accepted.contains(&a) {
        return Err(Error::Asset);
    }
    Ok(())
}
pub fn validate_state_assets(state: &State, p: &Protocol<'_>) -> Result<(), Error> {
    for a in &state.assets {
        validate_asset(a, p)?
    }
    Ok(())
}
