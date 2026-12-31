use ckboost_reward_workflow::{codec::*, hash};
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
fn main() {
    let s = State {
        owner: hash(&script(1)),
        revision: 9,
        concluded: true,
        assets: vec![vec![], script(9)],
        quotas: vec![Quota {
            quest: 1,
            balances: vec![1000, 900719925474099312345],
        }],
        reviewers: vec![Reviewer {
            lock: [3; 32],
            edit: true,
            accepted: true,
        }],
        awards: vec![Award {
            quest: 1,
            user: [2; 32],
            lock: script(2),
            rank: 1,
            amounts: vec![300, 9007199254740993],
            mainnet_ckb: 700,
            claimed: false,
        }],
    };
    for b in encode(&s) {
        print!("{b:02x}")
    }
    println!();
}
