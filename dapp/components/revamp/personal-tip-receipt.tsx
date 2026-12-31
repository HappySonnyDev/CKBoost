"use client";

import {useState} from "react";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import {shortWallet} from "./community-shared";
import {RevampButton} from "./ui";
import common from "./public-community.module.css";
import styles from "./personal-tip.module.css";

type Party = {name: string; address: string};
type Props = {
  title: string;
  amount: string;
  message?: string;
  sender: Party;
  recipient: Party;
  transactionHash: string;
  network: ProfileReadScope["network"];
  at?: number;
  history?: boolean;
  onClose: () => void;
};

function receiptTime(at?:number){
 if(!at||at<0||!Number.isFinite(new Date(at).getTime()))return "Unavailable";
 const parts=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"2-digit",hourCycle:"h23",minute:"2-digit",timeZoneName:"longOffset"}).formatToParts(at);
 const value=(type:Intl.DateTimeFormatPartTypes)=>parts.find(p=>p.type===type)?.value;
 const zone=value("timeZoneName")?.replace(/^GMT/,"UTC");
 return `${value("month")} ${value("day")} · ${value("hour")}:${value("minute")} (${zone==="UTC"?"UTC+00:00":zone})`;
}

export function PersonalTipReceiptView({
  title, amount, message, sender, recipient, transactionHash, network, at, history = false, onClose,
}: Props) {
  const [feedback, setFeedback] = useState("");
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(label + " copied.");
    } catch {
      setFeedback(`Copy unavailable. ${label} ${value}`);
    }
  }

  function party({name, address}: Party, side: string) {
    const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
    const label = address.startsWith("0x") ? "lock hash" : "wallet address";
    return <div className={styles.party} role="group" aria-label={side}>
      <span aria-hidden="true" className={styles.avatar}>{initials}</span>
      <div>
        <p data-person-name title={name}>{name}</p>
        <span className={common.address}>
          {shortWallet(address)}
          <button type="button" className={styles.copyParty} aria-label={`Copy ${label}`} title={address}
            onClick={() => void copy(address, `${side} ${label}`)} />
        </span>
      </div>
    </div>;
  }

  const explorer = network === "mainnet" ? "https://explorer.nervos.org" : "https://pudge.explorer.nervos.org";
  return <>
    <div className={styles.success} role={history ? undefined : "status"}>
      <span className={styles.badge} aria-hidden="true" />
      <strong>{title}</strong>
      {history ? <div className={styles.transfer}>
        <strong>{amount}</strong>
        {message && <span>“{message}”</span>}
      </div> : <p>{amount}</p>}
    </div>
    <div className={styles.details} data-history={history}>
      <div className={styles.parties}>
        {party(sender, "Sender")}
        <svg className={styles.arrow} aria-hidden="true" width="23" height="29" viewBox="0 0 23 29" fill="none">
          <path d="M3 15H20M12.5 8L20 15L12.5 22" stroke="currentColor" strokeWidth="1.8" />
        </svg>
        {party(recipient, "Recipient")}
      </div>
      <div className={styles.row}>
        <span>Transaction ID</span>
        <div>
          <span title={transactionHash}>{transactionHash.slice(0, 6)}…{transactionHash.slice(history ? -5 : -4)}</span>
          <button type="button" aria-label="Copy transaction ID" onClick={() => void copy(transactionHash, "Transaction ID")} />
          <a aria-label="View transaction" href={`${explorer}/transaction/${transactionHash}`} target="_blank" rel="noopener noreferrer" />
        </div>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      <div className={styles.row}><span>Timestamp</span><span>{receiptTime(at)}</span></div>
    </div>
    <div className={styles.done}><RevampButton autoFocus={!history} onClick={onClose}>Done</RevampButton></div>
  </>;
}
