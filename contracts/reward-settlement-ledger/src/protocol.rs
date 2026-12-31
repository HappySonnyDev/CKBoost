//! Validate the existing layout through the Registry's strict pure parser,
//! then extract only complete accepted scripts and the configured Points code.
use crate::{
    policy::{script_args, Hash},
    Error,
};
use alloc::vec::Vec;
fn num(bytes: &[u8], at: usize) -> Result<usize, Error> {
    Ok(u32::from_le_bytes(
        bytes
            .get(at..at + 4)
            .ok_or(Error::Scope)?
            .try_into()
            .map_err(|_| Error::Scope)?,
    ) as usize)
}
fn fields(bytes: &[u8], count: usize) -> Result<Vec<&[u8]>, Error> {
    if num(bytes, 0)? != bytes.len() || num(bytes, 4)? != (count + 1) * 4 {
        return Err(Error::Scope);
    }
    let mut result = Vec::new();
    for i in 0..count {
        let start = num(bytes, (i + 1) * 4)?;
        let end = if i + 1 == count {
            bytes.len()
        } else {
            num(bytes, (i + 2) * 4)?
        };
        result.push(bytes.get(start..end).ok_or(Error::Scope)?);
    }
    Ok(result)
}
pub struct Protocol<'a> {
    pub admins: Vec<Hash>,
    pub points_code: Hash,
    pub accepted: Vec<&'a [u8]>,
}
pub fn decode(bytes: &[u8]) -> Result<Protocol<'_>, Error> {
    let admins =
        ckboost_admin_registry::protocol::protocol_admins(bytes).map_err(|_| Error::Scope)?;
    let outer = fields(bytes, 6)?;
    let config = fields(outer[5], 5)?;
    let codes = fields(config[1], 10)?;
    let points_code: Hash = codes[5].try_into().map_err(|_| Error::Scope)?;
    let raw = codes[8];
    let accepted = if raw.len() == 4 {
        Vec::new()
    } else {
        let count = num(raw, 4)?
            .checked_div(4)
            .and_then(|n| n.checked_sub(1))
            .ok_or(Error::Scope)?;
        fields(raw, count)?
    };
    for script in &accepted {
        script_args(script)?;
    }
    Ok(Protocol {
        admins,
        points_code,
        accepted,
    })
}
