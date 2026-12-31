# Leaderboard reward settlement

The new Rewards & Recognition workflow lets a current platform Admin review a
closed reward period and pay up to ten recipients in one transaction. It is a
direct payment workflow, not an automatic distribution job or user claim pool.
Writes require an explicitly configured isolated Testnet QA profile and a
reviewed canonical Settlement Ledger deployment. The existing online ranking
page and contracts are not replaced or activated by this implementation.

## Ranking and allocation

- The period is `[startAtMs, endAtMs)`, using verified transaction block times.
- Points are scoped to the complete protocol Points script. The reader proves
  complete indexed history and canonical transactions, inputs and headers.
  Ordinary transfers do not earn additional score. Canonical ledger reward
  mints are excluded to avoid rewarding prior leaderboard distributions again.
- A reviewed Claimable Pool executable permits exact mint-time attribution to
  its registered recipients. A later claim does not earn the same score again.
  Any period-positive mint with existing Points inputs fails rather than guessing recipients, including valid single-wallet consolidation or mixed mint/transfer transactions; use separate standalone mints.
- Eligibility uses the current retained User, approved quest and verification
  records at the confirmed snapshot. Qualifying quest submissions must be in
  the period. This is not a reconstruction of historical approval dates or
  deleted records; the review exposes that coverage limitation.
- Qualified wallets are ranked by period Points descending, then by complete
  lock hash ascending for ties. Only wallets with positive scores qualify.
- Each configured tier receives its exact base-unit share. The combined
  fourth-to-tenth tier is divided among its actual recipients; indivisible
  remainder units go to earlier ranks. Unoccupied tiers are not redistributed.
- Unallocated CKB/UDT remains in the Admin wallet. Unallocated Points is never
  minted. An empty period may be explicitly recorded with zero awards.

## Review and payment

Preparation is read-only. It shows the complete recipient wallets, ranking,
asset amounts, unallocated amount, snapshot anchor, and separate recipient
storage, ledger growth and transaction fee costs. Only an explicit reviewed
confirmation requests a wallet signature. The Admin supplies native capacity
and any accepted UDT; Points uses the existing protocol Admin mint authority.

The transaction consumes the canonical ledger and Admin-owned funding inputs,
preserves prior ledger records, appends one immutable period record, and creates
the exact reviewed payment outputs. The protocol, Registry, campaigns, shared
FundingLock and User cells are not consumed. A durable scoped transaction
receipt is saved before broadcasting; uncertain submission permits confirmation
checks, never an automatic new signature or resend.

The independent ledger contract checks its creation identity, current Admin
authority, immutable period history, exact payouts and asset accounting. The
Admin attests to the ranking and eligibility evidence: the contract does not
reconstruct an indexer's historical leaderboard. Its duplicate protection
applies to the pinned canonical ledger and does not revoke separate Admin
wallet-transfer or Points-mint powers.

## Deployment boundary

The checked-in binding catalogue is empty. Synthetic VM artifacts are test-only
and cannot activate this workflow. Setup first reserves a separate native seed
cell. The executable must then be rebuilt for that seed's exact state TypeID,
retested and reviewed before new code deployment and ledger initialization.
Code storage, ledger storage, recipient storage and fees are separate costs.
Public deployment proofs and exact code data hashes select the capability;
matching bytecode names or caller-provided `confirmed` labels do not.

See [the contract format and VM instructions](../contracts/reward-settlement-ledger/README.md)
and [the public binding catalogue](../dapp/config/reward-settlement.json).
