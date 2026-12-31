use ckboost_reward_workflow::{codec::*, hash, policy::*, Error};
fn script(id: u8) -> Vec<u8> {
    let mut b = Vec::new();
    for n in [54u32, 16, 48, 49] {
        b.extend(n.to_le_bytes())
    }
    b.extend([id; 32]);
    b.push(1);
    b.extend(1u32.to_le_bytes());
    b.push(id);
    b
}
fn state() -> State {
    State {
        owner: hash(&script(1)),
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
fn auth(s: &State) -> Authority {
    Authority {
        actor: s.owner,
        admin: false,
        organizer: true,
        campaign_owner: s.owner,
    }
}
fn advance(s: &State) -> State {
    let mut n = s.clone();
    n.revision += 1;
    n
}
fn concluded() -> State {
    let mut s = state();
    s.concluded = true;
    s.quotas[0].balances[0] = 1000;
    s.awards.push(Award {
        quest: 1,
        user: [2; 32],
        lock: script(2),
        rank: 1,
        amounts: vec![300],
        mainnet_ckb: 0,
        claimed: false,
    });
    s
}
#[test]
fn exact_roundtrip_and_bounds() {
    let s = state();
    assert_eq!(decode(&encode(&s)), Ok(s.clone()));
    let mut extra = encode(&s);
    extra.push(0);
    assert_eq!(decode(&extra), Err(Error::Encoding));
    for len in 0..encode(&s).len() {
        assert!(decode(&encode(&s)[..len]).is_err());
    }
    let mut huge = vec![0; MAX_BYTES + 1];
    huge[..8].copy_from_slice(b"CKBRWD01");
    assert_eq!(decode(&huge), Err(Error::Bounds));
}
#[test]
fn initialization_requires_current_owner_or_admin_and_empty_escrow() {
    let s = state();
    assert_eq!(transition(None, &s, &auth(&s)), Ok(Action::Initialize));
    let mut outsider = auth(&s);
    outsider.actor = [9; 32];
    assert_eq!(transition(None, &s, &outsider), Err(Error::Permission));
    let mut funded = s.clone();
    funded.quotas[0].balances[0] = 1;
    assert_eq!(transition(None, &funded, &auth(&s)), Err(Error::Transition));
}
#[test]
fn canonical_reviewers_and_assets() {
    let mut s = state();
    s.reviewers = vec![
        Reviewer {
            lock: [2; 32],
            edit: false,
            accepted: false,
        },
        Reviewer {
            lock: [2; 32],
            edit: true,
            accepted: false,
        },
    ];
    assert!(decode(&encode(&s)).is_err());
    s.reviewers.clear();
    s.assets.push(vec![]);
    s.quotas[0].balances.push(0);
    assert!(decode(&encode(&s)).is_err());
}
#[test]
fn cannot_create_an_accepted_invitation_or_silently_upgrade_its_rights() {
    let s = state();
    let mut n = advance(&s);
    n.reviewers.push(Reviewer {
        lock: [2; 32],
        edit: false,
        accepted: true,
    });
    assert_eq!(transition(Some(&s), &n, &auth(&s)), Err(Error::Permission));
    n.reviewers[0].accepted = false;
    assert_eq!(transition(Some(&s), &n, &auth(&s)), Ok(Action::Reviewers));
    let mut b = n.clone();
    b.reviewers[0].accepted = true;
    let mut upgraded = advance(&b);
    upgraded.reviewers[0].edit = true;
    assert_eq!(
        transition(Some(&b), &upgraded, &auth(&s)),
        Err(Error::Permission)
    );
    upgraded.reviewers[0].accepted = false;
    assert_eq!(
        transition(Some(&b), &upgraded, &auth(&s)),
        Ok(Action::Reviewers)
    );
}
#[test]
fn only_invited_wallet_accepts_and_cannot_edit_another_invitation() {
    let mut s = state();
    s.reviewers.push(Reviewer {
        lock: [2; 32],
        edit: true,
        accepted: false,
    });
    let mut n = advance(&s);
    n.reviewers[0].accepted = true;
    let mut a = auth(&s);
    a.organizer = false;
    a.actor = [2; 32];
    assert_eq!(transition(Some(&s), &n, &a), Ok(Action::Accept));
    a.actor = [3; 32];
    assert_eq!(transition(Some(&s), &n, &a), Err(Error::Permission));
}
#[test]
fn view_or_unaccepted_edit_cannot_deposit_or_conclude() {
    for (edit, accepted) in [(false, true), (true, false)] {
        let mut s = state();
        s.reviewers.push(Reviewer {
            lock: [2; 32],
            edit,
            accepted,
        });
        let mut a = auth(&s);
        a.actor = [2; 32];
        let mut n = advance(&s);
        n.quotas[0].balances[0] = 10;
        assert_eq!(transition(Some(&s), &n, &a), Err(Error::Permission));
        n.quotas = s.quotas.clone();
        n.concluded = true;
        assert_eq!(transition(Some(&s), &n, &a), Err(Error::Permission));
    }
}
#[test]
fn accepted_edit_can_fund_and_conclude_but_not_manage_reviewers() {
    let mut s = state();
    s.reviewers.push(Reviewer {
        lock: [2; 32],
        edit: true,
        accepted: true,
    });
    let mut a = auth(&s);
    a.actor = [2; 32];
    let mut n = advance(&s);
    n.quotas[0].balances[0] = 10;
    assert_eq!(transition(Some(&s), &n, &a), Ok(Action::Deposit));
    n.quotas = s.quotas.clone();
    n.concluded = true;
    assert_eq!(transition(Some(&s), &n, &a), Ok(Action::Conclude));
    n.concluded = false;
    n.reviewers[0].edit = false;
    assert_eq!(transition(Some(&s), &n, &a), Err(Error::Permission));
}
#[test]
fn cannot_change_owner_assets_quest_identity_or_skip_revision() {
    let s = state();
    for index in 0..4 {
        let mut n = advance(&s);
        n.quotas[0].balances[0] = 10;
        match index {
            0 => n.owner = [9; 32],
            1 => n.assets.push(script(5)),
            2 => n.quotas[0].quest = 9,
            _ => n.revision += 1,
        };
        assert!(transition(Some(&s), &n, &auth(&s)).is_err());
    }
}
#[test]
fn oversubscribed_awards_and_duplicate_placements_fail() {
    let mut s = concluded();
    s.awards[0].amounts[0] = 1001;
    assert_eq!(decode(&encode(&s)), Err(Error::Amount));
    s.awards[0].amounts[0] = 100;
    let mut second = s.awards[0].clone();
    second.user = [3; 32];
    s.awards.push(second);
    assert!(decode(&encode(&s)).is_err());
}
#[test]
fn claims_pay_only_winner_and_reduce_exact_reserved_balance() {
    let s = concluded();
    let mut n = advance(&s);
    n.awards[0].claimed = true;
    n.quotas[0].balances[0] -= 300;
    let mut a = auth(&s);
    a.actor = hash(&script(2));
    assert_eq!(transition(Some(&s), &n, &a), Ok(Action::Claim));
    a.actor = s.owner;
    assert_eq!(transition(Some(&s), &n, &a), Err(Error::Recipient));
}
#[test]
fn claimed_awards_cannot_reset_or_change_amount_recipient_or_rank() {
    let mut s = concluded();
    s.awards[0].claimed = true;
    s.quotas[0].balances[0] = 700;
    for index in 0..4 {
        let mut n = advance(&s);
        match index {
            0 => n.awards[0].claimed = false,
            1 => n.awards[0].amounts[0] = 1,
            2 => n.awards[0].lock = script(9),
            _ => n.awards[0].rank = 2,
        };
        assert!(transition(Some(&s), &n, &auth(&s)).is_err());
    }
}
#[test]
fn reclaim_preserves_unclaimed_prizes_and_is_not_an_edit_reviewer_right() {
    let s = concluded();
    let mut n = advance(&s);
    n.quotas[0].balances[0] = 300;
    assert_eq!(transition(Some(&s), &n, &auth(&s)), Ok(Action::Reclaim));
    n.quotas[0].balances[0] = 0;
    assert_eq!(transition(Some(&s), &n, &auth(&s)), Err(Error::Amount));
    let mut a = auth(&s);
    a.actor = [2; 32];
    assert_eq!(transition(Some(&s), &n, &a), Err(Error::Permission));
}
#[test]
fn external_prizes_are_not_a_ckboost_claim() {
    let mut s = concluded();
    s.awards[0].amounts[0] = 0;
    s.awards[0].mainnet_ckb = 100;
    let mut n = advance(&s);
    n.awards[0].claimed = true;
    let mut a = auth(&s);
    a.actor = hash(&script(2));
    assert_eq!(transition(Some(&s), &n, &a), Err(Error::Recipient));
}
#[test]
fn conclude_without_winners_and_zero_remaining_reclaim_are_distinct() {
    let s = state();
    let mut n = advance(&s);
    n.concluded = true;
    assert_eq!(transition(Some(&s), &n, &auth(&s)), Ok(Action::Conclude));
    let no_op = advance(&n);
    assert_eq!(
        transition(Some(&n), &no_op, &auth(&n)),
        Err(Error::Transition)
    );
}

#[test]
fn shared_typescript_fixture_matches_rust_semantics() {
    let raw = include_str!("fixtures/populated.hex").trim();
    let bytes = (0..raw.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).unwrap())
        .collect::<Vec<_>>();
    let s = decode(&bytes).unwrap();
    assert_eq!(s.revision, 9);
    assert_eq!(s.quotas[0].balances[1], 900719925474099312345);
    assert_eq!(s.awards[0].amounts[1], 9007199254740993);
    assert_eq!(s.awards[0].mainnet_ckb, 700);
    assert_eq!(encode(&s), bytes);
}

#[test]
fn canonical_campaign_reviewers_override_historical_pool_permissions() {
    let mut b=state();let actor=[7;32];
    b.reviewers.push(Reviewer{lock:actor,edit:true,accepted:true});
    let a=Authority{actor,admin:false,organizer:false,campaign_owner:b.owner};
    let mut n=advance(&b);n.quotas[0].balances[0]=100;
    for (edit,accepted,allowed) in [(false,false,false),(false,true,false),(true,false,false),(true,true,true)] {
        let rows=[ckboost_reviewer_access::Reviewer{lock:actor,edit,accepted}];
        assert_eq!(transition_with_reviewers(Some(&b),&n,&a,Some(&rows)).is_ok(),allowed);
        let mut conclude=advance(&b);conclude.concluded=true;
        assert_eq!(transition_with_reviewers(Some(&b),&conclude,&a,Some(&rows)).is_ok(),allowed);
    }
    assert_eq!(transition_with_reviewers(Some(&b),&n,&a,Some(&[])),Err(Error::Permission));
    // Historical v1 remains available only when the campaign has no v2 registry.
    assert!(transition_with_reviewers(Some(&b),&n,&a,None).is_ok());
}
#[test]
fn canonical_campaign_permissions_cannot_be_self_granted_in_reward_pool() {
    let b=state();let mut n=advance(&b);n.reviewers.push(Reviewer{lock:[7;32],edit:true,accepted:false});
    assert_eq!(transition_with_reviewers(Some(&b),&n,&auth(&b),Some(&[])),Err(Error::Permission));
}
