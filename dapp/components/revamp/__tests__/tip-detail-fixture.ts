// Display fixtures only. No wallet, RPC, or protocol configuration.
export function tipDetailFixture(status: "granted" | "endorsing" = "granted") {
  const id = (character: string) => "0x" + character.repeat(64);
  const person = (name: string | null, key: string, suffix: string) => ({
    name,
    lockHash: id(key),
    lock: {hash: () => id(key)},
    address: "ckt1-example-wallet-" + suffix,
    telegram: false,
    submissions: [],
    userTypeId: null,
  });
  const granted = status === "granted";
  const proposer = person("Sam Wu", "1", "3m7p");
  const recipient = person(granted ? "Dev Chen" : null, "2", granted ? "3r8s" : "9x4k");
  const admin = person("Lee Doe", "3", "7r4p");
  const supporter = person("Nora Cheng", "4", "4n7q");
  const sender = person("Ari Tang", "5", "7k3s");
  const people = new Map([proposer, recipient, admin, supporter, sender].map((p) => [p.lockHash, p]));
  const ckb = {kind: "ckb", id: "ckb", decimals: 8, symbol: "CKB"};
  const points = {kind: "points", id: "points", decimals: 0, symbol: "Points"};
  const rewards = granted
    ? [{asset: ckb, amount: 120000000000n, precisionKnown: true}]
    : [
        {asset: points, amount: 80n, precisionKnown: true},
        {asset: ckb, amount: 60000000000n, precisionKnown: true},
      ];
  const title = granted ? "CKB ecosystem research notes" : "Developer onboarding checklist";
  const metadata = {
    contribution_title: title,
    contribution_type_tags: [granted ? "Research notes" : "Onboarding checklist"],
    long_description: "cid",
  };
  const data = {
    metadata,
    proposer_lock_hash: proposer.lockHash,
    target_lock_hash: recipient.lockHash,
    status: granted ? "granted" : "approved",
    rewards: {items: rewards},
    supporter_lock_hashes: granted ? [admin.lockHash, supporter.lockHash] : [admin.lockHash],
  };
  const at = Date.parse("2026-12-11T10:04:00+08:00");
  const selected = {
    id: id("7"),
    cell: {outPoint: {txHash: id("a"), index: 0n}},
    status,
    title,
    proposer,
    recipient,
    rewards,
    data,
    supporters: data.supporter_lock_hashes,
    requiredApprovals: 8,
    expiresAt: Date.now() + 2.5 * 86400000,
    summary: granted
      ? "Research notes documenting the CKB ecosystem."
      : "A checklist to help new developers get started with CKB.",
  };
  const history = [
    {
      id: "submitted",
      kind: "created",
      actorLockHash: proposer.lockHash,
      transactionHash: id("b"),
      at: Date.parse("2026-12-03T16:10:00+08:00"),
      data: {...data, status: "created", supporter_lock_hashes: []},
    },
    {
      id: "approved",
      kind: "approved",
      actorLockHash: admin.lockHash,
      transactionHash: id("c"),
      at: Date.parse("2026-12-04T10:00:00+08:00"),
      data: {...data, status: "approved", supporter_lock_hashes: [admin.lockHash]},
    },
    ...(granted
      ? [
          {id: "endorsement", kind: "endorsed", actorLockHash: supporter.lockHash, transactionHash: id("a"), at, data},
          {id: "payment", kind: "granted", actorLockHash: supporter.lockHash, transactionHash: id("a"), at, data},
        ]
      : []),
  ];
  const personalTips = [
    {
      id: "personal",
      transactionHash: id("d"),
      at: Date.parse("2026-12-08T14:02:00+08:00"),
      memo: {
        sender: sender.lockHash,
        recipient: recipient.lockHash,
        assetId: "ckb",
        amount: "10000000000",
        proposalId: selected.id,
        message: "",
      },
    },
  ];
  const state = {
    selected,
    people,
    history,
    personalTips,
    now: Date.now(),
    assets: [ckb],
    scope: {
      network: "testnet",
      protocolHash: id("9"),
      client: {addressPrefix: "ckt"},
      protocolCell: {outPoint: {txHash: id("8")}},
    },
    account: {isConnected: true, lockHash: id("6")},
    description: granted
      ? "Dev collected CKB ecosystem research in one place for other contributors."
      : "A practical checklist covering the first steps for a new CKB developer.",
  };
  return {state, grant: {transactionHash: id("a"), title, at, rewards}};
}
