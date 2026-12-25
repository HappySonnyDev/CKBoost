use crate::{Error, Hash};
use alloc::vec::Vec;
pub const MAX_BYTES: usize = 65536;
pub const MAX_SCRIPT: usize = 512;
pub const MAX_QUESTS: usize = 16;
pub const MAX_ASSETS: usize = 9;
pub const MAX_REVIEWERS: usize = 16;
pub const MAX_AWARDS: usize = 64;
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reviewer {
    pub lock: Hash,
    pub edit: bool,
    pub accepted: bool,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Quota {
    pub quest: u32,
    pub balances: Vec<u128>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Award {
    pub quest: u32,
    pub user: Hash,
    pub lock: Vec<u8>,
    pub rank: u16,
    pub amounts: Vec<u128>,
    pub mainnet_ckb: u64,
    pub claimed: bool,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    pub owner: Hash,
    pub revision: u64,
    pub concluded: bool,
    pub assets: Vec<Vec<u8>>,
    pub quotas: Vec<Quota>,
    pub reviewers: Vec<Reviewer>,
    pub awards: Vec<Award>,
}
pub struct Reader<'a> {
    pub bytes: &'a [u8],
    pub at: usize,
}
impl<'a> Reader<'a> {
    pub fn take(&mut self, n: usize) -> Result<&'a [u8], Error> {
        let end = self.at.checked_add(n).ok_or(Error::Bounds)?;
        let b = self.bytes.get(self.at..end).ok_or(Error::Encoding)?;
        self.at = end;
        Ok(b)
    }
    pub fn byte(&mut self) -> Result<u8, Error> {
        Ok(self.take(1)?[0])
    }
    pub fn flag(&mut self) -> Result<bool, Error> {
        match self.byte()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(Error::Encoding),
        }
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
    pub fn amount(&mut self) -> Result<u128, Error> {
        Ok(u128::from_le_bytes(
            self.take(16)?.try_into().map_err(|_| Error::Encoding)?,
        ))
    }
    pub fn hash(&mut self) -> Result<Hash, Error> {
        self.take(32)?.try_into().map_err(|_| Error::Encoding)
    }
    pub fn blob(&mut self) -> Result<Vec<u8>, Error> {
        let n = self.u16()? as usize;
        if n > MAX_SCRIPT {
            return Err(Error::Bounds);
        }
        Ok(self.take(n)?.to_vec())
    }
    pub fn count(&mut self, max: usize) -> Result<usize, Error> {
        let n = self.u16()? as usize;
        if n > max {
            return Err(Error::Bounds);
        }
        Ok(n)
    }
}
pub fn script_args(bytes: &[u8]) -> Result<&[u8], Error> {
    fn n(b: &[u8], at: usize) -> Result<usize, Error> {
        Ok(u32::from_le_bytes(
            b.get(at..at + 4)
                .ok_or(Error::Encoding)?
                .try_into()
                .map_err(|_| Error::Encoding)?,
        ) as usize)
    }
    if bytes.len() < 53
        || bytes.len() > MAX_SCRIPT
        || n(bytes, 0)? != bytes.len()
        || n(bytes, 4)? != 16
        || n(bytes, 8)? != 48
        || n(bytes, 12)? != 49
        || n(bytes, 49)? != bytes.len() - 53
        || ![0, 1, 2, 4].contains(&bytes[48])
    {
        return Err(Error::Encoding);
    }
    Ok(&bytes[53..])
}
pub fn decode(bytes: &[u8]) -> Result<State, Error> {
    if bytes.len() > MAX_BYTES {
        return Err(Error::Bounds);
    }
    let mut r = Reader { bytes, at: 0 };
    if r.take(8)? != b"CKBRWD01" || r.u32()? != 1 {
        return Err(Error::Encoding);
    }
    let owner = r.hash()?;
    let revision = r.u64()?;
    let concluded = r.flag()?;
    let count = r.count(MAX_ASSETS)?;
    if count == 0 {
        return Err(Error::Asset);
    }
    let mut assets = Vec::new();
    for i in 0..count {
        let b = r.blob()?;
        if (i == 0 && !b.is_empty())
            || (i > 0 && (b.is_empty() || script_args(&b).is_err()))
            || assets.contains(&b)
        {
            return Err(Error::Asset);
        }
        assets.push(b)
    }
    let count = r.count(MAX_QUESTS)?;
    if count == 0 {
        return Err(Error::Bounds);
    }
    let mut quotas: Vec<Quota> = Vec::new();
    for _ in 0..count {
        let quest = r.u32()?;
        if quotas.last().map_or(false, |q| q.quest >= quest) {
            return Err(Error::Encoding);
        }
        let mut balances = Vec::new();
        for _ in &assets {
            balances.push(r.amount()?)
        }
        quotas.push(Quota { quest, balances });
    }
    let count = r.count(MAX_REVIEWERS)?;
    let mut reviewers: Vec<Reviewer> = Vec::new();
    for _ in 0..count {
        let lock = r.hash()?;
        let edit = r.flag()?;
        let accepted = r.flag()?;
        if lock == [0; 32] || reviewers.last().map_or(false, |p| p.lock >= lock) {
            return Err(Error::Encoding);
        }
        reviewers.push(Reviewer {
            lock,
            edit,
            accepted,
        });
    }
    let count = r.count(MAX_AWARDS)?;
    let mut awards: Vec<Award> = Vec::new();
    for _ in 0..count {
        let quest = r.u32()?;
        let user = r.hash()?;
        let lock = r.blob()?;
        script_args(&lock)?;
        let rank = r.u16()?;
        let mut amounts = Vec::new();
        for _ in &assets {
            amounts.push(r.amount()?)
        }
        let mainnet_ckb = r.u64()?;
        let claimed = r.flag()?;
        if user == [0; 32]
            || rank > 3
            || awards
                .last()
                .map_or(false, |p| (p.quest, p.user) >= (quest, user))
            || !quotas.iter().any(|q| q.quest == quest)
            || rank != 0 && awards.iter().any(|p| p.quest == quest && p.rank == rank)
        {
            return Err(Error::Encoding);
        }
        awards.push(Award {
            quest,
            user,
            lock,
            rank,
            amounts,
            mainnet_ckb,
            claimed,
        });
    }
    if r.at != bytes.len() || owner == [0; 32] || !concluded && !awards.is_empty() {
        return Err(Error::Encoding);
    }
    let state = State {
        owner,
        revision,
        concluded,
        assets,
        quotas,
        reviewers,
        awards,
    };
    totals(&state)?;
    reserved(&state)?;
    Ok(state)
}
pub fn encode(s: &State) -> Vec<u8> {
    fn blob(out: &mut Vec<u8>, b: &[u8]) {
        out.extend((b.len() as u16).to_le_bytes());
        out.extend(b)
    }
    let mut b = b"CKBRWD01".to_vec();
    b.extend(1u32.to_le_bytes());
    b.extend(s.owner);
    b.extend(s.revision.to_le_bytes());
    b.push(s.concluded as u8);
    b.extend((s.assets.len() as u16).to_le_bytes());
    for a in &s.assets {
        blob(&mut b, a)
    }
    b.extend((s.quotas.len() as u16).to_le_bytes());
    for q in &s.quotas {
        b.extend(q.quest.to_le_bytes());
        for a in &q.balances {
            b.extend(a.to_le_bytes())
        }
    }
    b.extend((s.reviewers.len() as u16).to_le_bytes());
    for r in &s.reviewers {
        b.extend(r.lock);
        b.push(r.edit as u8);
        b.push(r.accepted as u8)
    }
    b.extend((s.awards.len() as u16).to_le_bytes());
    for a in &s.awards {
        b.extend(a.quest.to_le_bytes());
        b.extend(a.user);
        blob(&mut b, &a.lock);
        b.extend(a.rank.to_le_bytes());
        for amount in &a.amounts {
            b.extend(amount.to_le_bytes())
        }
        b.extend(a.mainnet_ckb.to_le_bytes());
        b.push(a.claimed as u8)
    }
    b
}
pub fn totals(s: &State) -> Result<Vec<u128>, Error> {
    let mut out = alloc::vec![0u128;s.assets.len()];
    for q in &s.quotas {
        if q.balances.len() != out.len() {
            return Err(Error::Encoding);
        }
        for (i, n) in q.balances.iter().enumerate() {
            out[i] = out[i].checked_add(*n).ok_or(Error::Amount)?
        }
    }
    if out[0] > u64::MAX as u128 {
        return Err(Error::Amount);
    }
    Ok(out)
}
pub fn reserved(s: &State) -> Result<Vec<Vec<u128>>, Error> {
    let mut out = alloc::vec![alloc::vec![0u128;s.assets.len()];s.quotas.len()];
    for a in s.awards.iter().filter(|a| !a.claimed) {
        let i = s
            .quotas
            .iter()
            .position(|q| q.quest == a.quest)
            .ok_or(Error::Scope)?;
        if a.amounts.len() != s.assets.len() {
            return Err(Error::Encoding);
        }
        for (j, n) in a.amounts.iter().enumerate() {
            out[i][j] = out[i][j].checked_add(*n).ok_or(Error::Amount)?;
            if out[i][j] > s.quotas[i].balances[j] {
                return Err(Error::Amount);
            }
        }
    }
    Ok(out)
}
