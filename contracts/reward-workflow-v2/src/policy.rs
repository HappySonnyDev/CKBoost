use crate::{
    codec::{reserved, State},
    hash, Error, Hash,
};
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Initialize,
    Reviewers,
    Accept,
    Deposit,
    Conclude,
    Claim,
    Reclaim,
}
pub struct Authority {
    pub actor: Hash,
    pub admin: bool,
    pub organizer: bool,
    pub campaign_owner: Hash,
}
pub fn transition(
    before: Option<&State>,
    after: &State,
    auth: &Authority,
) -> Result<Action, Error> {transition_with_reviewers(before,after,auth,None)}
pub fn transition_with_reviewers(before: Option<&State>, after: &State, auth: &Authority, reviewers: Option<&[ckboost_reviewer_access::Reviewer]>) -> Result<Action,Error> {
    let owner = auth.actor == auth.campaign_owner && auth.organizer;
    let manages = auth.admin || owner;
    if after.owner != auth.campaign_owner {
        return Err(Error::Scope);
    }
    let b = match before {
        None => {
            if !manages {
                return Err(Error::Permission);
            }
            if after.revision != 0
                || after.concluded
                || !after.reviewers.is_empty()
                || !after.awards.is_empty()
                || after
                    .quotas
                    .iter()
                    .any(|q| q.balances.iter().any(|n| *n != 0))
            {
                return Err(Error::Transition);
            }
            return Ok(Action::Initialize);
        }
        Some(value) => value,
    };
    if b.owner != after.owner
        || b.assets != after.assets
        || b.revision.checked_add(1) != Some(after.revision)
        || b.quotas.len() != after.quotas.len()
        || b.quotas
            .iter()
            .zip(&after.quotas)
            .any(|(a, b)| a.quest != b.quest)
    {
        return Err(Error::Transition);
    }
    if reviewers.is_some() && b.reviewers != after.reviewers {return Err(Error::Permission)}
    let edits = manages || reviewers.map_or(false,|rows|ckboost_reviewer_access::can_edit(rows,&auth.actor))
        || reviewers.is_none() && b.reviewers
            .iter()
            .any(|r| r.lock == auth.actor && r.edit && r.accepted);
    if b.concluded == after.concluded
        && b.quotas == after.quotas
        && b.awards == after.awards
        && b.reviewers != after.reviewers
    {
        if manages {
            for new in &after.reviewers {
                if new.accepted
                    && !b
                        .reviewers
                        .iter()
                        .any(|old| old.lock == new.lock && old.edit == new.edit && old.accepted)
                {
                    return Err(Error::Permission);
                }
            }
            return Ok(Action::Reviewers);
        }
        if b.reviewers.len() != after.reviewers.len() {
            return Err(Error::Permission);
        }
        let mut changes = 0;
        for (old, new) in b.reviewers.iter().zip(&after.reviewers) {
            if old != new {
                if old.lock != auth.actor
                    || old.lock != new.lock
                    || old.edit != new.edit
                    || old.accepted
                    || !new.accepted
                {
                    return Err(Error::Permission);
                }
                changes += 1
            }
        }
        return if changes == 1 {
            Ok(Action::Accept)
        } else {
            Err(Error::Permission)
        };
    }
    if b.reviewers != after.reviewers {
        return Err(Error::Transition);
    }
    if !b.concluded && !after.concluded && b.awards == after.awards {
        if !edits {
            return Err(Error::Permission);
        }
        let mut increased = false;
        for (old, new) in b.quotas.iter().zip(&after.quotas) {
            for (a, z) in old.balances.iter().zip(&new.balances) {
                if z < a {
                    return Err(Error::Amount);
                }
                increased |= z > a
            }
        }
        return if increased {
            Ok(Action::Deposit)
        } else {
            Err(Error::Transition)
        };
    }
    if !b.concluded && after.concluded && b.quotas == after.quotas {
        if !edits {
            return Err(Error::Permission);
        }
        if after.awards.iter().any(|a| a.claimed) {
            return Err(Error::Transition);
        }
        reserved(after)?;
        return Ok(Action::Conclude);
    }
    if !b.concluded || !after.concluded {
        return Err(Error::Transition);
    }
    if b.awards == after.awards {
        if !manages {
            return Err(Error::Permission);
        }
        let remaining = reserved(b)?;
        let mut decrease = false;
        for (i, q) in after.quotas.iter().enumerate() {
            if q.balances != remaining[i] {
                return Err(Error::Amount);
            }
            decrease |= q.balances != b.quotas[i].balances
        }
        return if decrease {
            Ok(Action::Reclaim)
        } else {
            Err(Error::Transition)
        };
    }
    if b.awards.len() != after.awards.len() {
        return Err(Error::Transition);
    }
    let mut expected = b.quotas.clone();
    let mut changes = 0;
    for (old, new) in b.awards.iter().zip(&after.awards) {
        let mut original = new.clone();
        original.claimed = old.claimed;
        if original != *old || old.claimed && !new.claimed {
            return Err(Error::Transition);
        }
        if old.claimed != new.claimed {
            if hash(&old.lock) != auth.actor || old.amounts.iter().all(|n| *n == 0) {
                return Err(Error::Recipient);
            }
            changes += 1;
            let i = expected
                .iter()
                .position(|q| q.quest == old.quest)
                .ok_or(Error::Scope)?;
            for (j, n) in old.amounts.iter().enumerate() {
                expected[i].balances[j] = expected[i].balances[j]
                    .checked_sub(*n)
                    .ok_or(Error::Amount)?
            }
        }
    }
    if changes == 0 || changes > 16 || expected != after.quotas {
        return Err(Error::Transition);
    }
    Ok(Action::Claim)
}
