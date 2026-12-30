"use client";

import {SigningProgress} from "./signing-progress";
import {useCopyValue} from "./copy-feedback";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {ccc} from "@ckb-ccc/core";
import {Breadcrumb} from "./breadcrumb";
import {useEffect, useEffectEvent, useRef, useState, type ReactNode} from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {RevampButton, RevampTextarea, RevampSelect, RevampTag} from "./ui";
import {useRevampTheme} from "./theme";
import {ProfileAvatar} from "./profile-avatar";
import {isPhoto} from "@/lib/profile/avatar";
import {ProfileBadgeHistory} from "./profile-badge-history";
import {claimedDate} from "./profile-badges";
import type {ProfileBadge} from "@/lib/revamp/profile-badges";
import {badgeArtwork, claimedMilestones} from "@/lib/revamp/badge-presentation";
import type {useAdminUsers} from "@/lib/revamp/use-admin-users";
import type {AdminAccessPlan, AdminUserRecord, AdminUserRole, AdminUserVerification} from "@/lib/revamp/admin-users-model";
import styles from "./admin-users.module.css";

export type AdminUsersState = ReturnType<typeof useAdminUsers>;
export function AdminUsersDetailLayout({children}: {children: ReactNode}) {return <main id="revamp-main" className={styles.detailMain}>{children}</main>;}
const labels: Record<AdminUserRole, string> = {member: "Member", organizer: "Organizer", "platform-admin": "Platform admin"};
const number = (value: number | bigint | null | undefined) => value == null ? "—" : value.toLocaleString("en-US");
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;
const initials = (value: string | null) => value?.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase() || "?";
function UserAvatar({record, large = false}: {record: AdminUserRecord; large?: boolean}) {
  const {avatar, displayName} = record;
  // Cropped photos belong to the local QA server only. Never send their digests to another origin.
  const hidePhoto = avatar && isPhoto(avatar) && (typeof window === "undefined" || window.location.origin !== "http://localhost:9014");
  return <span className={large ? styles.largeAvatar : styles.avatar} aria-hidden="true">
    <ProfileAvatar value={hidePhoto ? null : avatar} fallback={initials(displayName)} />
  </span>;
}
const message = (error: unknown) => error instanceof Error ? error.message : "Unable to complete this action. Try again.";
function date(value: number | null, full = false) {if (value == null) return "Unavailable"; return new Intl.DateTimeFormat("en-US", {month: "short", day: "numeric", ...(full ? {year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false} as const : {})}).format(value);}
function Icon({name}: {name: "caret" | "close" | "search" | "check" | "copy"}) {
  return <span aria-hidden="true" className={`${styles.icon} ${styles[name === "search" ? "searchGlyph" : name]}`} />;
}
function Verification({record}: {record: AdminUserRecord}) {return <span className={styles.verification}>{record.telegram && <RevampTag pill tone="blue">Telegram</RevampTag>}{record.manual === true && <RevampTag pill tone="green">Manual</RevampTag>}{!record.telegram && record.manual === false && <RevampTag pill>Unverified</RevampTag>}{record.manual === null && <span className={styles.unknown} title="Manual verification registry is unavailable for this protocol.">{record.telegram ? "Manual: unknown" : "Unknown"}</span>}</span>;}
function ErrorNotice({error, retry}: {error: string | null; retry?: () => void}) {return error ? <p role="alert" className={styles.error}>{error}{retry && <button type="button" onClick={retry}>Retry</button>}</p> : null;}
function ResourceNotice({resource, label, retry}: {resource: {loading: boolean; error: string | null}; label: string; retry?: () => void}) {return <><ErrorNotice error={resource.error} retry={retry} />{resource.loading && <LoadingSkeleton label={`Loading ${label}…`} lines={3}/>}</>;}
function userChangeActive({operation}: AdminUsersState) {
  return !!operation && operation.phase !== "confirmed" && operation.phase !== "error";
}

// Host the dock above the table. Sorting, paging or filtering a submitting row
// out of view must not make an active signature request disappear.
function UserChangeProgress({workspace}: {workspace: AdminUsersState}) {
  const op = workspace.operation;
  if (!op || op.phase === "error") return null;
  const {verification} = op;
  return <SigningProgress title={verification ? "Verify identity" : "Change access"}
    stage={op.phase === "signing" ? "wallet" : op.phase} txHash={op.transactionHash}
    detail={op.phase === "confirmed" ? verification ? "Identity verified." : "Access updated."
      : op.phase === "confirming" ? "Checking confirmations and updated permissions. No new signature needed." : undefined}/>;
}

function Access({workspace, verificationOpen, children}: {workspace: AdminUsersState; verificationOpen: boolean; children: ReactNode}) {
  // A wallet recheck can unmount VerifyModal while the request is in flight.
  // Show the hook's scoped result only after access returns, never a second dialog.
  const op = workspace.operation;
  if (workspace.access === "allowed") return <>
    {!verificationOpen && op?.verification && op.phase === "error" &&
      <ErrorNotice error={op.error || "Identity verification could not be completed."} />}
    {children}
    <UserChangeProgress workspace={workspace}/>
  </>;
  return <section className={styles.access}><h2>{workspace.access === "disconnected" ? "Connect an Admin wallet" : workspace.access === "denied" ? "Admin access required" : workspace.access === "error" ? "Unable to check access" : <LoadingSkeleton label="Checking Admin access…"/>}</h2><p>{workspace.error || (workspace.access === "denied" ? "The connected wallet is not a platform Admin in the current protocol." : "Users are scoped to the current CKBoost protocol.")}</p>{workspace.access === "disconnected" ? <RevampButton onClick={workspace.onConnect}>Connect wallet</RevampButton> : workspace.access !== "checking" && <RevampButton variant="secondary" onClick={workspace.onRetry}>Retry access check</RevampButton>}</section>;
}
function Copy({value, label}: {value: string; label: string}) {
  return <ScopedCopy key={value} value={value} label={label} />;
}
function ScopedCopy({value, label}: {value: string; label: string}) {
  const {copied,copy}=useCopyValue(value);
  return <>
    <button type="button" className={styles.copyButton} aria-label={`Copy ${label}`} onClick={copy}><Icon name="copy" /></button>
    <span className={styles.srOnly} role="status">{copied === null ? "" : copied ? `${label} copied` : "Copy failed. Select and copy the full value."}</span>
  </>;
}
function Modal({open, title, description, onClose, restoreFocus, children, busy = false}: {open: boolean; title: string; description: string; onClose: () => void; restoreFocus?: () => void; children: ReactNode; busy?: boolean}) {
  const {portalContainer} = useRevampTheme();
  return <Dialog.Root open={open} onOpenChange={value => {if (!value && !busy) onClose();}}><Dialog.Portal container={portalContainer ?? undefined}><Dialog.Overlay className={styles.backdrop} /><Dialog.Content className={styles.dialog} onCloseAutoFocus={event => {if (restoreFocus) {event.preventDefault(); restoreFocus();}}} onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onPointerDownOutside={event => {if (busy) event.preventDefault();}}><div className={styles.dialogHeading}><div className={styles.titleRow}><Dialog.Title>{title}</Dialog.Title><Dialog.Close aria-label="Close modal" disabled={busy} className={styles.closeButton}><Icon name="close" /></Dialog.Close></div><Dialog.Description>{description}</Dialog.Description></div>{children}</Dialog.Content></Dialog.Portal></Dialog.Root>;
}
const roles = Object.keys(labels) as AdminUserRole[];
const roleDetails: Record<AdminUserRole, string> = {
  member: "Participate in campaigns and submit quests.",
  organizer: "Create campaigns and review quest submissions.",
  "platform-admin": "Approve campaigns and manage platform access.",
};
function RoleLabel({role}: {role: AdminUserRole}) {
  return <span><strong>{labels[role]}</strong><small>{roleDetails[role]}</small></span>;
}
type RolePreview = {restoreFocus: () => void; role: AdminUserRole; result: Promise<{plan: AdminAccessPlan} | {error: string}>};

function RoleAccessMenu({workspace, record, label}: {workspace: AdminUsersState; record: AdminUserRecord; label?: string}) {
  const {portalContainer} = useRevampTheme();
  const [preview, setPreview] = useState<RolePreview | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  function select(role: AdminUserRole) {
    if (role === record.role || openingDialog.current) return;
    openingDialog.current = true;
    // The menu can only request a fresh preview. Confirm & sign remains a separate gesture.
    const result = workspace.previewAccess(record.address, role).then(plan => ({plan}), error => ({error: message(error)}));
    setPreview({role, result, restoreFocus: () => trigger.current?.focus()});
  }
  return <>
    <Menu.Root>
      <Menu.Trigger ref={trigger} disabled={userChangeActive(workspace)} className={styles.roleButton}
        aria-label={label ?? `Change access for ${record.displayName || short(record.address)}`}>
        {labels[record.role]}<Icon name="caret" />
      </Menu.Trigger>
      <Menu.Portal container={portalContainer ?? undefined}>
        <Menu.Content className={styles.roleMenu} sideOffset={4} align="start" collisionPadding={8}
          aria-label="Role access" onCloseAutoFocus={event => {if (openingDialog.current) event.preventDefault();}}>
          <Menu.RadioGroup value={record.role}>
            {roles.map(role => <Menu.RadioItem key={role} value={role}
              aria-label={labels[role]} textValue={labels[role]} onSelect={() => select(role)}>
              <RoleLabel role={role}/>
              <Menu.ItemIndicator className={styles.roleSelected} />
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
    {preview && <AccessModal workspace={workspace} wallet={record.address} preview={preview} onClose={() => {
      openingDialog.current = false;
      setPreview(null);
    }} />}
  </>;
}

function AccessModal({workspace, wallet, preview, onClose}: {workspace: AdminUsersState; wallet: string; preview?: RolePreview; onClose: () => void}) {
  const [address, setAddress] = useState(wallet), [role, setRole] = useState<AdminUserRole>(preview?.role ?? "member"), [plan, setPlan] = useState<AdminAccessPlan | null>(null), [busy, setBusy] = useState(!!preview), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    void preview.result.then(result => {
      if (!active) return;
      if ("plan" in result) setPlan(result.plan);
      else setError(result.error);
      setBusy(false);
    });
    return () => {active = false;};
  }, [preview]);
  const inFlight = useRef(false);
  const value = address.trim();
  const [editingWallet,setEditingWallet] = useState(!preview);
  const [revision, setRevision] = useState(0);
  const [checked, setChecked] = useState<{
    key: string; invalid?: boolean; plan?: AdminAccessPlan; error?: string;
  }>();
  const key = JSON.stringify([workspace.viewerLockHash, workspace.protocolTypeHash, value, role, revision]);
  const previewAccess = useEffectEvent(() => workspace.previewAccess(value, role));
  useEffect(() => {
    if (!value || !editingWallet) return;
    let active = true;
    async function check() {
      try {
        if (!value.startsWith("ckt1")) throw Error();
        await ccc.Address.fromString(value, new ccc.ClientPublicTestnet());
      } catch {
        if (active) setChecked({key, invalid:true});
        return;
      }
      if (!active) return;
      try {
        const result = await previewAccess();
        if (active) setChecked({key, plan:result});
      } catch (error) {
        if (active) setChecked({key, error:message(error)});
      }
    }
    void check();
    return () => {active = false;};
  }, [key, value, editingWallet]);
  const current = checked?.key === key ? checked : undefined;
  const invalid = current?.invalid;
  const reviewed = plan ?? current?.plan;
  async function submit() {
    if (busy || inFlight.current || !reviewed) return;
    inFlight.current=true;
    setBusy(true);
    setError(null);
    try {
      // changeAccess revalidates this exact plan against fresh protocol data.
      await workspace.changeAccess(reviewed);
      onClose();
    } catch (error) {setError(message(error));}
    finally {setBusy(false);inFlight.current=false;}
  }
  if (busy && inFlight.current) return workspace.operation ? null : <SigningProgress title="Change access" stage="preparing"/>;
  return <Modal open restoreFocus={preview?.restoreFocus} title={plan ? "Confirm access changes" : "Change access"} description={plan ? "Review changes before signing." : "Enter the user’s wallet address and choose their new role."} onClose={onClose} busy={busy && inFlight.current}>
    {busy && !plan && !inFlight.current ? <LoadingSkeleton label="Checking the current protocol and wallet…" lines={3}/> : !plan ? <div className={styles.accessForm}><div className={styles.addressFields}><div><label>Input method</label><div className={styles.method}>CKB address<Icon name="caret" /></div></div><div><label htmlFor="admin-access-wallet">Wallet address <span>*</span></label><RevampTextarea rows={1} id="admin-access-wallet" value={address} disabled={busy}
        aria-invalid={invalid} aria-describedby={invalid?"wallet-error":undefined}
        onChange={event=>{setEditingWallet(true);setChecked(undefined);setAddress(event.target.value.replace(/[\r\n]/g,""));setError(null);}} placeholder="ckt1…" autoComplete="off" spellCheck={false} />
        {invalid && <span id="wallet-error" role="alert">Enter a valid CKB Testnet address starting with ckt1.</span>}
        </div></div><fieldset disabled={busy} className={styles.roles}><legend>Role <span>*</span></legend>
          {roles.map(value => <label key={value}>
            <input type="radio" name="admin-access-role" value={value} checked={role === value}
              onChange={() => {setRole(value);setChecked(undefined);setError(null);}} />
            <span className={styles.radio} data-checked={role === value} />
            <RoleLabel role={value}/>
          </label>)}
        </fieldset>
        {value && editingWallet && !current && <LoadingSkeleton label="Checking permissions" lines={2}/>}
        {current?.plan && <div className={styles.plan} aria-live="polite">
          <strong>Permission changes</strong>
          <ul>{current.plan.changes.map(change => <li key={change}>{change}</li>)}</ul>
        </div>}
        {current?.error && <ErrorNotice error={current.error} retry={() => setRevision(n => n+1)}/>}
      </div> : <div className={styles.plan}><p className={styles.mono}>{plan.walletAddress}</p><p>Selected role: <strong>{labels[plan.role]}</strong></p><ul>{plan.changes.map(change => <li key={change}>{change}</li>)}</ul><p className={styles.note}>Campaign reviewer assignments stay the same.</p></div>}
    <ErrorNotice error={error} />
    <div className={styles.dialogActions}>{plan && !busy && <RevampButton variant="secondary" onClick={() => {setEditingWallet(true); setPlan(null); setError(null);}}>Back</RevampButton>}<RevampButton disabled={busy || !reviewed} loading={busy} onClick={() => void submit()}>{plan ? "Confirm & sign" : "Change access"}</RevampButton></div>
  </Modal>;
}
function VerifyModal({workspace, record, onClose}: {workspace: AdminUsersState; record: AdminUserRecord; onClose: () => void}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null); const inFlight = useRef(false);
  const joined = workspace.joined.data?.[record.id];
  if (busy) return workspace.operation ? null : <SigningProgress title="Verify identity" stage="preparing"/>;
  return <Modal open title="Verify identity" description="Review saved activity. Manual verification is separate from Telegram." onClose={onClose} busy={busy}>
    <div className={styles.verifyAccount}><div className={styles.accountLine}><UserAvatar record={record} /><div><strong data-person-name title={record.displayName || "Unnamed member"}>{record.displayName || "Unnamed member"}</strong><div className={styles.fullValue}><span>{record.address}</span><Copy value={record.address} label="wallet address" /></div></div></div><dl className={styles.accountDates}><div><dt>Joined</dt><dd title={joined?.error ?? undefined}>{workspace.joined.loading && !joined ? <LoadingSkeleton label="Loading…"/> : date(joined?.at ?? null, true)}</dd></div><div><dt>Last active</dt><dd>{date(record.lastActiveAt, true)}</dd></div></dl></div>
    <div className={styles.verifyStats}><h3>Account activity</h3><dl><div><dt>Recorded points</dt><dd>{number(record.recordedPoints)}</dd></div><div><dt>Campaigns participated</dt><dd>{number(record.campaignsParticipated)}</dd></div><div><dt>Quests submitted</dt><dd>{number(record.questsSubmitted)}</dd></div></dl></div>
    <div className={styles.identifier}><label>User type ID</label><div className={styles.fullValue}><span>{record.id}</span><Copy value={record.id} label="user type ID" /></div></div>
    {record.manual !== true && !workspace.manualAvailable && <p role="status" className={styles.capability}>{workspace.manualLoading ? <LoadingSkeleton label="Checking the scoped Admin registry…"/> : workspace.manualUnavailableReason}</p>}<ErrorNotice error={error} />
    <div className={styles.dialogActions}><RevampButton disabled={!workspace.manualAvailable || record.manual === true} loading={busy} onClick={async () => {if (inFlight.current) return; inFlight.current = true; setBusy(true); setError(null); try {await workspace.verifyIdentity(record); onClose();} catch (error) {setError(message(error));} finally {setBusy(false); inFlight.current = false;}}}>{record.manual ? "Already manually verified" : "Verify identity"}</RevampButton></div>
  </Modal>;
}
function UserActions({record, onVerify, disabled}: {record: AdminUserRecord; onVerify: () => void; disabled: boolean}) {
  const {portalContainer} = useRevampTheme();
  return <Menu.Root><Menu.Trigger className={styles.more} aria-label={`Actions for ${record.displayName || short(record.address)}`}>•••</Menu.Trigger><Menu.Portal container={portalContainer ?? undefined}><Menu.Content className={styles.menu} sideOffset={2} align="end" alignOffset={11} collisionPadding={8}><Menu.Item disabled={disabled} onSelect={onVerify}>Verify identity</Menu.Item><Menu.Item asChild><Link prefetch={false} href={`/revamp/admin/tipping?recipient=${encodeURIComponent(record.address)}`}>Tip user</Link></Menu.Item><Menu.Item asChild><Link prefetch={false} href={`/revamp/admin/users/${record.id}`}>View details</Link></Menu.Item></Menu.Content></Menu.Portal></Menu.Root>;
}
function SortHeader({workspace, field, children, title}: {
  workspace: AdminUsersState; field: AdminUsersState["sort"]["field"]; children: string; title?: string;
}) {
  const direction = workspace.sort.field === field ? workspace.sort.direction : undefined;
  return <th scope="col" aria-sort={direction} title={title}>
    <button type="button" className={styles.sortButton} data-field={field} onClick={() => workspace.onSort(field)}>
      {children}<span aria-hidden="true" className={styles.sort} />
    </button>
  </th>;
}
export function AdminUsersWorkspace({workspace}: {workspace: AdminUsersState}) {
  const identity = `${workspace.protocolTypeHash}:${workspace.viewerLockHash}`;
  return <ScopedDirectory key={identity} identity={identity} workspace={workspace} />;
}
function ScopedDirectory({workspace, identity}: {workspace: AdminUsersState; identity: string}) {
  const [accessWallet, setAccessWallet] = useState<string | null>(null), [verify, setVerify] = useState<AdminUserRecord | null>(null);
  const waitingForDates = workspace.sort.field === "joined" && !!workspace.filteredCount && !workspace.joined.data;
  return <Access workspace={workspace} verificationOpen={!!verify}><section className={styles.directory} aria-label="User directory"><h2>Users {workspace.users.data ? `(${workspace.users.data.length})` : ""}</h2><div className={styles.filters}><div className={styles.filterGroup}><div className={styles.search}><Icon name="search" /><textarea rows={1} aria-label="Search users by name or wallet" placeholder="Search by name or CKT address…" value={workspace.search} onChange={event => workspace.onSearch(event.target.value.replace(/[\r\n]/g, ""))} /></div><RevampSelect label="Filter users by role" value={workspace.role} displayValue={`Role: ${workspace.role === "all" ? "All" : labels[workspace.role]}`} onValueChange={value => workspace.onRole(value as AdminUserRole | "all")} options={[{value: "all", label: "All roles"}, ...Object.entries(labels).map(([value, label]) => ({value, label}))]} /><RevampSelect label="Filter users by verification" value={workspace.verification} displayValue={`Verification: ${{all: "All", telegram: "Telegram", manual: "Manual", unverified: "Unverified"}[workspace.verification]}`} onValueChange={value => workspace.onVerification(value as AdminUserVerification)} options={[{value: "all", label: "All verifications"}, {value: "telegram", label: "Telegram"}, {value: "manual", label: "Manual"}, {value: "unverified", label: "Unverified"}]} /></div><RevampButton disabled={userChangeActive(workspace)} onClick={() => setAccessWallet("")}>Change access</RevampButton></div>
    <ResourceNotice resource={workspace.users} label="users" retry={workspace.onRetry} />
    {workspace.sort.field === "joined" && <ResourceNotice resource={workspace.joined} label="verified join dates" retry={workspace.onRetryDates} />}
    {workspace.users.data && <div className={styles.tableScroll}><table className={styles.usersTable} aria-label="Users"><colgroup>{[344, 176, 236, 152, 152, 148, 56].map((width, i) => <col key={i} style={{width: `${width / 1264 * 100}%`}} />)}</colgroup><thead><tr>
      <SortHeader workspace={workspace} field="user">User</SortHeader>
      <th>Role</th><th>Verification</th>
      <SortHeader workspace={workspace} field="points" title="Points recorded in the user profile. Open user details for the spendable balance.">Recorded points</SortHeader>
      <SortHeader workspace={workspace} field="lastActive">Last active</SortHeader>
      <SortHeader workspace={workspace} field="joined" title="Verified creation time">Time joined</SortHeader>
      <th><span className={styles.srOnly}>Actions</span></th>
    </tr></thead><tbody>{workspace.visible.map(record => <tr key={record.id}><td><div className={styles.user}><UserAvatar record={record} /><div><div className={styles.userTitle}><Link prefetch={false} href={`/revamp/admin/users/${record.id}`} data-person-name title={record.displayName || "Unnamed member"}>{record.displayName || "Unnamed member"}</Link>{workspace.viewerLockHash === record.lockHash && <span className={styles.you}>You</span>}</div><span className={styles.wallet} title={record.address}>{short(record.address)}</span></div></div></td><td data-label="Role"><RoleAccessMenu key={record.lockHash} workspace={workspace} record={record} /></td><td data-label="Verification"><Verification record={record} /></td><td data-label="Recorded points">{number(record.recordedPoints)}</td><td data-label="Last active"><time dateTime={record.lastActiveAt ? new Date(record.lastActiveAt).toISOString() : undefined}>{date(record.lastActiveAt)}</time></td><td data-label="Time joined" title={workspace.joined.data?.[record.id]?.error ?? undefined}>{workspace.joined.loading && !workspace.joined.data?.[record.id] ? <LoadingSkeleton label="Loading…"/> : date(workspace.joined.data?.[record.id]?.at ?? null)}</td><td><UserActions disabled={userChangeActive(workspace)} record={record} onVerify={() => setVerify(record)} /></td></tr>)}</tbody></table></div>}
    {workspace.users.data && !waitingForDates && !workspace.visible.length && <p className={styles.empty}>{workspace.users.data.length ? "No users match these filters." : "No registered users in this protocol yet."}</p>}
    {!waitingForDates && workspace.filteredCount !== null && workspace.filteredCount > workspace.pageSize && <nav aria-label="User pages" className={styles.pagination}><RevampButton size="small" variant="secondary" disabled={workspace.page === 0} onClick={() => workspace.onPage(workspace.page - 1)}>Previous</RevampButton><span>Page {workspace.page + 1} of {Math.ceil(workspace.filteredCount / workspace.pageSize)}</span><RevampButton size="small" variant="secondary" disabled={(workspace.page + 1) * workspace.pageSize >= workspace.filteredCount} onClick={() => workspace.onPage(workspace.page + 1)}>Next</RevampButton></nav>}
  </section>{accessWallet !== null && <AccessModal key={`${identity}:${accessWallet}`} workspace={workspace} wallet={accessWallet} onClose={() => setAccessWallet(null)} />}{verify && <VerifyModal key={`${identity}:${verify.id}`} workspace={workspace} record={verify} onClose={() => setVerify(null)} />}</Access>;
}

function currentData<T>({data, loading, error}: {data: T | null; loading: boolean; error: string | null}) {
  return loading || error ? null : data;
}

function AdminBadges({workspace}: {workspace: AdminUsersState}) {
  const registry = currentData(workspace.badges);
  const claimed = registry?.definitionsStatus === "ready" ? claimedMilestones(registry.badges) : [];
  return <section className={styles.achievements} aria-label="Achievements">
    <h3>Achievements</h3>
    <ResourceNotice resource={workspace.badges} label="badges" retry={workspace.onRetryBadges} />
    {registry && !claimed.length && <p className={styles.note}>
      {registry.definitionsStatus === "not-configured" ? "No platform badges configured." : "No claimed platform badges."}
    </p>}
    {!!claimed.length && <ClaimedBadges key={claimed.map(badge => badge.id).join(",")} claimed={claimed} />}
  </section>;
}

function ClaimedBadges({claimed}: {claimed: readonly ProfileBadge[]}) {
  const [active, setActive] = useState<string | null>(null);
  return <div>{claimed.map(badge => {
    if (badge.classification === "other") return <RevampTag key={badge.id}>{badge.title}</RevampTag>;
    const artwork = badgeArtwork[badge.classification];
    // A receiver proves a claim. A retained submission or Telegram flag
    // does not independently establish when the badge was earned.
    return <ProfileBadgeHistory key={badge.id} name={badge.title}
      src={artwork.profile}
      artworkSrc={artwork.admin}
      earnedIcon="/assets/revamp/admin-users-badge-earned.svg"
      description={badge.description || artwork.description}
      claimedLabel={claimedDate(badge.claimedAt) ?? "Unavailable"}
      earnedLabel={badge.historyPending ? "Checking history…" : claimedDate(badge.earnedAt ?? null) ?? "Unavailable"}
      openOnHover open={active === badge.id}
      onOpenChange={open => setActive(current => open ? badge.id : current === badge.id ? null : current)}
    />;
  })}</div>;
}

type ActivityEvent = {id: string; kind: "campaign" | "quest" | "badge" | "user"; title: string; detail: string; at: number | null;
  campaignId?: string; status?: "approved" | "pending"};

function AdminActivities({workspace, record}: {workspace: AdminUsersState; record: AdminUserRecord}) {
  const campaigns = currentData(workspace.campaigns);
  const badges = currentData(workspace.badges);
  const joined = currentData(workspace.joined)?.[record.id];
  // Retained submissions may have been edited or re-submitted. Their current
  // review state is not a dated approval, a first submission or a Points event.
  const events: ActivityEvent[] = (campaigns?.activities ?? []).map(row => ({
    kind: "quest", id: `quest:${row.id}`, title: "Quest submitted",
    detail: `${row.campaignTitle} · ${row.questTitle || `Quest ${row.questId}`}`,
    at: row.submittedAt, campaignId: row.campaignId, status: row.status,
  }));
  for (const row of campaigns?.created ?? []) {
    events.push({kind:"campaign", id:`campaign:${row.id}`, title:"Campaign created",
      detail:row.title, campaignId:row.id, at:row.createdAt ?? null});
  }
  if (badges?.definitionsStatus === "ready") {
    // earnedAt is the first verified submission block, distinct from both
    // the mutable quest timestamps and the later badge claim.
    const first = badges.badges.find(badge => badge.classification === "first-submission" &&
      badge.claimed && !badge.historyPending && badge.earnedAt && Number.isSafeInteger(badge.earnedAt) &&
      badge.earnedAt > 0 && badge.claimedAt && Math.floor(badge.earnedAt / 1000) * 1000 <= badge.claimedAt);
    if (first?.earnedAt) events.push({kind: "quest", id: "first-submission", title: "First quest submitted",
      detail: "First submission confirmed on chain", at: first.earnedAt});
    for (const badge of badges.badges) if (badge.claimed) {
      events.push({kind: "badge", id: `badge:${badge.id}`, title: "Badge claimed", detail: badge.title, at: badge.claimedAt});
    }
  }
  if (record.telegram) events.push({kind: "user", id: "telegram", title: "Telegram verified", detail: "Telegram connected to this account", at: workspace.telegramVerifiedAt});
  if (joined?.at && !joined.error) events.push({kind: "user", id: "joined", title: "Joined CKBoost", detail: "Account created", at: joined.at});
  for (const event of events) if (!event.at || event.at < 0 || !Number.isFinite(new Date(event.at).getTime())) event.at = null;
  events.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id));
  const shortDate = new Intl.DateTimeFormat("en-US", {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
  return <div role="tabpanel" id="admin-user-activities" aria-labelledby="admin-user-tab-activities" className={`${styles.detailPanel} ${styles.activityPanel}`}>
    <h3>Activity history</h3>
    <ResourceNotice resource={workspace.campaigns} label="activities" retry={workspace.onRetryCampaigns} />
    <ResourceNotice resource={workspace.joined} label="registration date" retry={workspace.onRetryDates} />
    <ErrorNotice error={joined?.error ?? null} retry={workspace.onRetryDates} />
    {!badges && <p className={styles.note}>{workspace.badges.loading ? <LoadingSkeleton label="Loading badge activity…"/> : "Badge activity is unavailable."}</p>}
    {events.length ? <ol className={styles.events}>{events.map(event => <li key={event.id}>
      <span className={styles.activityIcon} data-kind={event.kind} aria-hidden="true" />
      <div>
        <strong>{event.title}</strong>
        <div className={styles.activityDetail}>
          {event.campaignId ? <Link prefetch={false} href={`/revamp/campaign/${event.campaignId}${event.kind==="quest" ? "?tab=quests" : ""}`}>{event.detail}</Link> : event.detail}
          {event.status && <> · <span>{event.status === "approved" ? "Approved" : "Under review"}</span></>}
        </div>
      </div>
      {event.at ? <time title={claimedDate(event.at) ?? undefined} dateTime={new Date(event.at).toISOString()}>{shortDate.format(event.at)}</time>
        : <span className={styles.missingTime}>Time unavailable</span>}
    </li>)}</ol> : campaigns && badges && joined && !joined.error && <p className={styles.empty}>No activity yet.</p>}
  </div>;
}

const profileTabs = ["campaigns", "activities", "rewards"] as const;
export function AdminUserProfile({workspace}: {workspace: AdminUsersState}) {
  const scope = `${workspace.protocolTypeHash}:${workspace.viewerLockHash}:${workspace.target?.id}`;
  return <ScopedUserProfile key={scope} workspace={workspace} scope={scope} />;
}

function ScopedUserProfile({workspace, scope}: {workspace: AdminUsersState; scope: string}) {
  const [tab, setTab] = useState<"campaigns" | "activities" | "rewards">("campaigns"), [campaignTab, setCampaignTab] = useState<"participated" | "created">("participated");
  const [verifying, setVerifying] = useState(false);
  const record = workspace.target;
  const campaignRows = workspace.campaigns.data?.[campaignTab], activities = workspace.campaigns.data?.activities;
  return <Access workspace={workspace} verificationOpen={verifying && !!record}><Breadcrumb parents={[{label:"Platform admin",href:"/revamp/admin"},{label:"Users", href:"/revamp/admin/users"}]} current={record?.displayName || "User profile"} /><ResourceNotice resource={workspace.users} label="profile" retry={workspace.onRetry} />{workspace.users.data && !record && <p className={styles.empty}>This exact User type is not live in the current protocol.</p>}
    {record && <div className={styles.profile}><aside className={styles.sidebar}><div className={styles.cover} data-role={record.role}><img alt="" src={`/assets/revamp/admin-users-cover-${record.role === "platform-admin" ? "admin" : record.role}.svg`} /></div><UserAvatar record={record} large /><div className={styles.identity}><h2>{record.displayName || "Unnamed member"}</h2><p>Last active · {claimedDate(record.lastActiveAt) ?? "Unavailable"}</p><Verification record={record} /><div className={styles.profileRole}><span>Role</span><RoleAccessMenu key={record.lockHash} workspace={workspace} record={record} label="Change this user's access" /></div></div>
      <div className={styles.profileTotals}><span>Spendable Points</span><strong>{number(workspace.points.data)}</strong><ResourceNotice resource={workspace.points} label="Points" retry={workspace.onRetryPoints} /><dl><div><dt>Participated</dt><dd>{number(workspace.campaigns.data?.participated.length)}</dd></div><div><dt>Created</dt><dd>{number(workspace.campaigns.data?.created.length)}</dd></div><div><dt>Quests</dt><dd>{number(activities?.length)}</dd></div></dl></div>
      <div className={styles.identifiers}><div><label>Wallet address <Copy value={record.address} label="wallet address" /></label><p>{record.address}</p></div><div><label>User type ID <Copy value={record.id} label="user type ID" /></label><p>{record.id}</p></div></div>
      <AdminBadges workspace={workspace} />
      <div className={styles.adminTools}>
        <div><span>Joined</span>
          <p title={workspace.joined.data?.[record.id]?.error ?? undefined}>{workspace.joined.loading ? <LoadingSkeleton label="Loading…"/> : date(currentData(workspace.joined)?.[record.id]?.at ?? null, true)}</p>
        </div>
        <RevampButton disabled={userChangeActive(workspace)} variant="secondary" size="small" onClick={() => setVerifying(true)}>Verify identity</RevampButton>
      </div>
    </aside><section className={styles.profileContent}>
      <div className={styles.tabs} role="tablist" aria-label="User profile sections">
        {profileTabs.map((value, index) => <button key={value} type="button" role="tab" id={`admin-user-tab-${value}`}
          aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} aria-controls={`admin-user-${value}`}
          onClick={() => {setTab(value); workspace.onTabChange(value);}}
          onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? profileTabs.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + profileTabs.length) % profileTabs.length;
            const button = document.getElementById(`admin-user-tab-${profileTabs[next]}`);
            button?.focus();
            button?.click();
          }}>{value[0].toUpperCase() + value.slice(1)}</button>)}
      </div>
      {tab === "campaigns" && <div role="tabpanel" id="admin-user-campaigns" aria-labelledby="admin-user-tab-campaigns"><div className={styles.segments}>{(["participated", "created"] as const).map(value => <button key={value} aria-pressed={campaignTab === value} onClick={() => setCampaignTab(value)}>{value === "participated" ? "Participated" : "Created"} ({number(workspace.campaigns.data?.[value].length)})</button>)}</div><div className={styles.detailPanel}><ResourceNotice resource={workspace.campaigns} label="campaigns" retry={workspace.onRetryCampaigns} />{campaignRows && (campaignRows.length ? <div className={styles.tableScroll}><table className={styles.campaignTable}><thead><tr><th>Campaign</th><th>Quests submitted</th><th>Points earned</th></tr></thead><tbody>{campaignRows.map(row => <tr key={row.id}><td><Link prefetch={false} href={`/revamp/campaign/${row.id}`}>{row.title}</Link></td><td>{number(row.questsSubmitted)}</td><td className={styles.accent}>{number(row.pointsEarned)}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>No {campaignTab} campaigns.</p>)}<p className={styles.note}>Current accepted quest awards, including unclaimed Points. These are separate from spendable wallet balance.</p></div></div>}
      {tab === "activities" && <AdminActivities workspace={workspace} record={record} />}
      {tab === "rewards" && <div role="tabpanel" id="admin-user-rewards" aria-labelledby="admin-user-tab-rewards" className={styles.detailPanel}><h3>Points transactions</h3><p className={styles.note}>Positive Points changes within up to 20 matching wallet transactions; not complete earnings history. Campaign provenance is unknown.</p><ResourceNotice resource={workspace.rewards} label="rewards" retry={workspace.onRetryRewards} />{workspace.rewards.data && (workspace.rewards.data.length ? <ul className={styles.rewards}>{workspace.rewards.data.map(row => <li key={row.id}><div><strong>Positive wallet Points change</strong><span className={styles.accent}>+{number(row.amount)} Points</span></div><p>{date(row.occurredAt, true)} · {row.transactionHash && <a href={row.explorerUrl ?? undefined} target="_blank" rel="noreferrer">{short(row.transactionHash)}</a>}</p></li>)}</ul> : <p className={styles.empty}>No positive Points changes in the returned transactions.</p>)}</div>}
    </section></div>}{verifying && record && <VerifyModal key={scope} workspace={workspace} record={record} onClose={() => setVerifying(false)} />}</Access>;
}
