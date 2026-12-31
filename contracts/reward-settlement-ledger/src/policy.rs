//! Canonical binary policy. Rankings/eligibility are explicitly Admin-attested;
//! this ledger enforces their frozen allocation and one-time exact payment.
use crate::Error;
use alloc::vec::Vec;
use blake2b_ref::Blake2bBuilder;
pub const MAGIC: &[u8; 8] = b"CKBRWDLG";
pub const MAX_BYTES: usize = 131_072;
pub const MAX_RECORDS: usize = 128;
pub const MAX_SCRIPT: usize = 1024;
pub const MAX_PAYOUTS: usize = 10;
pub const CKB: u64 = 100_000_000;
pub type Hash = [u8; 32];
#[derive(Debug)]
pub struct Payout<'a> {
    pub rank: u8,
    pub lock: &'a [u8],
    pub amount: u128,
    pub storage_ckb: u64,
    pub output_index: u32,
}
#[derive(Debug)]
pub struct Record<'a> {
    pub raw: &'a [u8],
    pub period_id: &'a [u8],
    pub config_hash: Hash,
    pub evidence_hash: Hash,
    pub anchor_hash: Hash,
    pub anchor_height: u64,
    pub anchor_time_ms: u64,
    pub start_ms: u64,
    pub end_ms: u64,
    pub asset_kind: u8,
    pub asset_script: &'a [u8],
    pub total: u128,
    pub awarded: u128,
    pub remainder: u128,
    pub payouts: Vec<Payout<'a>>,
}
#[derive(Debug)]
pub struct Ledger<'a> {
    pub protocol: Hash,
    pub registry: Hash,
    pub revision: u64,
    pub records: Vec<Record<'a>>,
}
pub fn hash(bytes: &[u8]) -> Hash {
    let mut result = [0; 32];
    let mut h = Blake2bBuilder::new(32)
        .personal(b"ckb-default-hash")
        .build();
    h.update(bytes);
    h.finalize(&mut result);
    result
}
pub fn period_key(protocol: &Hash, registry: &Hash, id: &[u8]) -> Hash {
    let mut data = b"CKBOOST_REWARD_PERIOD_V1".to_vec();
    data.extend(protocol);
    data.extend(registry);
    data.extend((id.len() as u16).to_le_bytes());
    data.extend(id);
    hash(&data)
}
pub(crate) struct Reader<'a> {
    pub bytes: &'a [u8],
    pub at: usize,
}
impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }
    pub fn take(&mut self, n: usize) -> Result<&'a [u8], Error> {
        let end = self.at.checked_add(n).ok_or(Error::Bounds)?;
        let value = self.bytes.get(self.at..end).ok_or(Error::Encoding)?;
        self.at = end;
        Ok(value)
    }
    pub fn u8(&mut self) -> Result<u8, Error> {
        Ok(self.take(1)?[0])
    }
    pub fn u16(&mut self) -> Result<u16, Error> {
        Ok(u16::from_le_bytes(
            self.take(2)?.try_into().map_err(|_| Error::Encoding)?,
        ))
    }
    pub fn u32(&mut self) -> Result<u32, Error> {
        Ok(u32::from_le_bytes(
            self.take(4)?.try_into().map_err(|_| Error::Encoding)?,
        ))
    }
    pub fn u64(&mut self) -> Result<u64, Error> {
        Ok(u64::from_le_bytes(
            self.take(8)?.try_into().map_err(|_| Error::Encoding)?,
        ))
    }
    pub fn u128(&mut self) -> Result<u128, Error> {
        Ok(u128::from_le_bytes(
            self.take(16)?.try_into().map_err(|_| Error::Encoding)?,
        ))
    }
    pub fn hash(&mut self) -> Result<Hash, Error> {
        let h: Hash = self.take(32)?.try_into().map_err(|_| Error::Encoding)?;
        if h == [0; 32] {
            return Err(Error::Scope);
        }
        Ok(h)
    }
    pub fn blob(&mut self) -> Result<&'a [u8], Error> {
        let n = usize::from(self.u16()?);
        if n > MAX_SCRIPT {
            return Err(Error::Bounds);
        }
        self.take(n)
    }
    pub fn done(&self) -> Result<(), Error> {
        if self.at == self.bytes.len() {
            Ok(())
        } else {
            Err(Error::Encoding)
        }
    }
}
fn le32(bytes: &[u8], at: usize) -> Result<usize, Error> {
    Ok(u32::from_le_bytes(
        bytes
            .get(at..at + 4)
            .ok_or(Error::Script)?
            .try_into()
            .map_err(|_| Error::Script)?,
    ) as usize)
}
/// Strict Molecule Script (not a hash prefix or a display asset identifier).
pub fn script_args(script: &[u8]) -> Result<&[u8], Error> {
    if script.len() < 53
        || script.len() > MAX_SCRIPT
        || le32(script, 0)? != script.len()
        || le32(script, 4)? != 16
        || le32(script, 8)? != 48
        || le32(script, 12)? != 49
        || le32(script, 49)? != script.len() - 53
        || ![0, 1, 2, 4].contains(&script[48])
    {
        return Err(Error::Script);
    }
    Ok(&script[53..])
}
pub fn occupied(lock: &[u8], typ: Option<&[u8]>, data_len: usize) -> Result<u64, Error> {
    let mut bytes = 41usize
        .checked_add(script_args(lock)?.len())
        .and_then(|n| n.checked_add(data_len))
        .ok_or(Error::Capacity)?;
    if let Some(t) = typ {
        bytes = bytes
            .checked_add(33 + script_args(t)?.len())
            .ok_or(Error::Capacity)?;
    }
    u64::try_from(bytes)
        .map_err(|_| Error::Capacity)?
        .checked_mul(CKB)
        .ok_or(Error::Capacity)
}
fn record(bytes: &[u8]) -> Result<Record<'_>, Error> {
    let mut r = Reader::new(bytes);
    let n = usize::from(r.u16()?);
    if n == 0 || n > 80 {
        return Err(Error::Bounds);
    }
    let id = r.take(n)?;
    if !id
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
    {
        return Err(Error::Encoding);
    }
    let (config_hash, evidence_hash, anchor_hash) = (r.hash()?, r.hash()?, r.hash()?);
    let (anchor_height, anchor_time_ms, start_ms, end_ms) =
        (r.u64()?, r.u64()?, r.u64()?, r.u64()?);
    if start_ms == 0 || end_ms <= start_ms || anchor_time_ms < end_ms {
        return Err(Error::Anchor);
    }
    let (asset_kind, asset_script) = (r.u8()?, r.blob()?);
    match asset_kind {
        0 if asset_script.is_empty() => {}
        1 | 2 if !asset_script.is_empty() => {
            script_args(asset_script)?;
        }
        _ => return Err(Error::Script),
    }
    let (total, awarded, remainder) = (r.u128()?, r.u128()?, r.u128()?);
    if total == 0 || awarded.checked_add(remainder) != Some(total) {
        return Err(Error::Amount);
    }
    let count = usize::from(r.u8()?);
    if count > MAX_PAYOUTS || (count == 0) != (awarded == 0) {
        return Err(Error::Bounds);
    }
    let mut payouts: Vec<Payout<'_>> = Vec::with_capacity(count);
    let mut sum = 0u128;
    for _ in 0..count {
        let (rank, lock) = (r.u8()?, r.blob()?);
        script_args(lock)?;
        let (amount, storage_ckb, output_index) = (r.u128()?, r.u64()?, r.u32()?);
        if rank == 0
            || rank > 10
            || payouts.last().map_or(false, |p| p.rank >= rank)
            || payouts
                .iter()
                .any(|p| p.lock == lock || p.output_index == output_index)
            || amount == 0
        {
            return Err(Error::Payout);
        }
        let min = occupied(
            lock,
            if asset_kind == 0 {
                None
            } else {
                Some(asset_script)
            },
            if asset_kind == 0 { 0 } else { 16 },
        )?;
        let expected_storage = if asset_kind == 0 {
            let amount = u64::try_from(amount).map_err(|_| Error::Amount)?;
            min.saturating_sub(amount)
        } else {
            min
        };
        if storage_ckb != expected_storage {
            return Err(Error::Capacity);
        }
        if asset_kind == 0 {
            u64::try_from(amount)
                .map_err(|_| Error::Amount)?
                .checked_add(storage_ckb)
                .ok_or(Error::Amount)?;
        }
        sum = sum.checked_add(amount).ok_or(Error::Amount)?;
        payouts.push(Payout {
            rank,
            lock,
            amount,
            storage_ckb,
            output_index,
        });
    }
    if sum != awarded {
        return Err(Error::Amount);
    }
    r.done()?;
    Ok(Record {
        raw: bytes,
        period_id: id,
        config_hash,
        evidence_hash,
        anchor_hash,
        anchor_height,
        anchor_time_ms,
        start_ms,
        end_ms,
        asset_kind,
        asset_script,
        total,
        awarded,
        remainder,
        payouts,
    })
}
pub fn decode(bytes: &[u8]) -> Result<Ledger<'_>, Error> {
    if bytes.len() > MAX_BYTES {
        return Err(Error::Bounds);
    }
    let mut r = Reader::new(bytes);
    if r.take(8)? != MAGIC || r.u32()? != 1 {
        return Err(Error::Encoding);
    }
    let (protocol, registry, revision, count) = (r.hash()?, r.hash()?, r.u64()?, r.u32()? as usize);
    if count > MAX_RECORDS {
        return Err(Error::Bounds);
    }
    if revision != count as u64 {
        return Err(Error::Transition);
    }
    let mut records: Vec<Record<'_>> = Vec::with_capacity(count);
    for _ in 0..count {
        let n = r.u32()? as usize;
        let next = record(r.take(n)?)?;
        if records.iter().any(|old| old.period_id == next.period_id) {
            return Err(Error::Transition);
        }
        records.push(next);
    }
    r.done()?;
    Ok(Ledger {
        protocol,
        registry,
        revision,
        records,
    })
}
pub fn transition(
    before: Option<&Ledger<'_>>,
    after: &Ledger<'_>,
    protocol: &Hash,
    registry: &Hash,
) -> Result<(), Error> {
    if &after.protocol != protocol || &after.registry != registry {
        return Err(Error::Scope);
    }
    match before {
        None if after.revision == 0 && after.records.is_empty() => Ok(()),
        Some(old)
            if old.protocol == after.protocol
                && old.registry == after.registry
                && old.revision.checked_add(1) == Some(after.revision)
                && after.records.len() == old.records.len() + 1
                && old
                    .records
                    .iter()
                    .zip(&after.records)
                    .all(|(a, b)| a.raw == b.raw) =>
        {
            Ok(())
        }
        _ => Err(Error::Transition),
    }
}
