"use client";
import { FigmaIcon } from "./figma-icon";
import { useRef, useState, type RefObject } from "react";
import type { RewardScreen } from "@/lib/revamp/reward-preview-screens";
import {
  blankPreviewAward,
  initialPreviewAwards,
  previewAssetOptions,
  previewAwardTokens,
  previewAwardsTotal,
  previewAwardLabel,
  previewCandidates,
  previewQuestTitles,
  type PreviewAward,
  type PreviewAwardAsset,
  type PreviewQuestAwards,
} from "@/lib/revamp/reward-preview-model";
import { formatRewardPreviewAmount as units } from "@/lib/revamp/reward-creation";
import { RevampButton, RevampInput, RevampIcon } from "./ui";
import {
  RewardPreviewSelect as RevampSelect,
  RewardPreviewField as Field,
  RewardPreviewModal,
} from "./reward-preview-ui";
import styles from "./reward-workflow-preview.module.css";
import conclusion from "./reward-conclusion.module.css";
import { WinnerSelection } from "./winner-selection";
import { assetMenuPlacement, OrganizerPayoutInfo, organizerPayoutHint, RewardConclusionSteps } from "./reward-conclusion-dialog";

function PreviewSummary({ quest }: { quest: PreviewQuestAwards }) {
  const total = previewAwardsTotal([quest]);
  const assets = [...total.assets.keys()];
  const columns = assets.length + 1;
  return (
    <table
      className={conclusion.review}
      data-points={columns === 1 || undefined}
      data-mixed={columns > 1 || undefined}
      data-split={columns === 2 || undefined}
      data-dense={columns > 2 || undefined}
    >
      <thead>
        <tr>
          <th>Winner</th>
          <th>Bonus points</th>
          {assets.map((asset) => (
            <th key={asset}>
              {previewAwardLabel(asset)}
              {asset === "ckb-mainnet" && <OrganizerPayoutInfo />}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {quest.winners.map((name, rank) => {
          const award = quest.ranked ? quest.placements[rank] : quest.same;
          const tokens = previewAwardTokens(award);
          return (
            <tr key={name}>
              <td>
                {quest.ranked && `${rank + 1}. `}
                {name}
              </td>
              <td data-label="Bonus points">{award.points}</td>
              {assets.map((asset) => (
                <td data-label={previewAwardLabel(asset)} key={asset}>
                  {tokens.find((token) => token.asset === asset)?.amount ?? "—"}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Quest total</th>
          <td data-label="Bonus points">{total.points.toLocaleString("en-US")}</td>
          {assets.map((asset) => (
            <td data-label={previewAwardLabel(asset)} key={asset}>
              {units(total.assets.get(asset)!)}
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

export function RewardConclusionPreview({
  screen,
  approvedNames = previewCandidates,
  returnFocusRef,
  onClose,
  onConclude,
}: {
  screen: RewardScreen;
  approvedNames?: string[];
  returnFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConclude: (quests: PreviewQuestAwards[]) => void;
}) {
  const key = screen.key;
  const [step, setStep] = useState(() =>
    screen.view !== "wizard"
      ? 1
      : key.includes("review")
      ? 3
      : key.includes("awards") || key.includes("network-options")
      ? 2
      : 1
  );
  const [expanded, setExpanded] = useState(key === "review-no-second-winners" ? [1] : [0]);
  const [awards, setAwards] = useState<PreviewQuestAwards[]>(() => {
    const data = initialPreviewAwards(screen.view === "wizard" && key !== "winners-empty");
    if (key === "winner-one") data[0].winners = [previewCandidates[0]];
    if (key.includes("ranked")) data[0].ranked = true;
    if (key.includes("mainnet")) data[0].same.asset = "ckb-mainnet";
    if (key.includes("points")) {
      data[0].same.token = false;
      data[0].placements.forEach((value) => (value.token = false));
    }
    return data;
  });
  const total = previewAwardsTotal(awards),
    selected = awards.reduce((sum, item) => sum + item.winners.length, 0);
  const patchQuest = (index: number, patch: Partial<PreviewQuestAwards>) =>
    setAwards((previous) => previous.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const patchAward = (index: number, name: string | null, patch: Partial<PreviewAward>) =>
    setAwards((previous) =>
      previous.map((item, i) => {
        if (i !== index) return item;
        if (name === null) return { ...item, same: { ...item.same, ...patch } };
        const rank = item.winners.indexOf(name);
        return {
          ...item,
          placements: item.placements.map((prize, j) => (j === rank ? { ...prize, ...patch } : prize)),
        };
      })
    );
  const toggle = (index: number) =>
    setExpanded((previous) => (previous.includes(index) ? previous.filter((i) => i !== index) : [...previous, index]));
  // Match the award editor. Swapping winners keeps the amounts attached to the place.
  const drafts = useRef(new Map<string, string>());
  const draftKey = (index: number, name: string | null, asset: PreviewAwardAsset) =>
    [index, name === null ? "same" : awards[index].winners.indexOf(name), asset].join(":");
  const addToken = (index: number, name: string | null, award: PreviewAward) => {
    const used = previewAwardTokens(award).map((row) => row.asset);
    const asset = (["ckb-testnet", "rusd", "ckb-mainnet"] as const).find((key) => !used.includes(key));
    if (!asset) return;
    const amount = drafts.current.get(draftKey(index, name, asset)) ?? "0";
    if (!award.token) patchAward(index, name, { token: true, amount, asset });
    else patchAward(index, name, { extra: [...(award.extra ?? []), { asset, amount }] });
  };
  const editAward = (index: number, name: string | null, award: PreviewAward) => (
    <div className={styles.awardFields}>
      <Field label="Bonus Points">
        <RevampInput
          aria-label={`Quest ${index + 1} ${name ?? "all winners"} bonus Points`}
          inputMode="numeric"
          value={award.points}
          onChange={(event) => patchAward(index, name, { points: event.target.value })}
        />
      </Field>
      {previewAwardTokens(award).map((token, tokenIndex) => {
        const isPrimary = award.token && tokenIndex === 0,
          extraIndex = tokenIndex - (award.token ? 1 : 0);
        const change = (patch: Partial<{ asset: PreviewAwardAsset; amount: string }>) =>
          isPrimary
            ? patchAward(index, name, patch)
            : patchAward(index, name, {
                extra: award.extra?.map((value, i) => (i === extraIndex ? { ...value, ...patch } : value)),
              });
        return (
          <div className={styles.tokenRow} key={tokenIndex}>
            <Field label="Reward asset">
              <RevampSelect
                label={`Quest ${index + 1} ${name ?? "all winners"} token ${tokenIndex + 1} asset`}
                value={token.asset}
                placement={assetMenuPlacement}
                contentClassName={conclusion.assetMenu}
                options={previewAssetOptions.map((option) => ({
                  ...option,
                  description: option.value === "ckb-mainnet" ? organizerPayoutHint : undefined,
                  disabled:
                    token.asset !== option.value && previewAwardTokens(award).some((row) => row.asset === option.value),
                }))}
                defaultOpen={
                  key.includes("network-options") &&
                  index === 0 &&
                  tokenIndex === 0 &&
                  (name === null || name === awards[index].winners[0])
                }
                onValueChange={(value) => {
                  const asset = value as PreviewAwardAsset;
                  drafts.current.set(draftKey(index, name, token.asset), token.amount);
                  change({ asset, amount: drafts.current.get(draftKey(index, name, asset)) ?? "0" });
                }}
              />
            </Field>
            <Field label="Amount">
              <RevampInput
                aria-label={`Quest ${index + 1} ${name ?? "all winners"} token ${tokenIndex + 1} amount`}
                inputMode="decimal"
                value={token.amount}
                onChange={(event) => change({ amount: event.target.value })}
              />
            </Field>
            <RevampButton
              variant="secondary"
              size="icon"
              className={styles.danger}
              aria-label={`Remove token ${tokenIndex + 1} for Quest ${index + 1} ${name ?? "all winners"}`}
              onClick={() => {
                drafts.current.delete(draftKey(index, name, token.asset));
                if (isPrimary) patchAward(index, name, { token: false });
                else patchAward(index, name, { extra: award.extra?.filter((_, i) => i !== extraIndex) });
              }}
            >
              <FigmaIcon name="trash" size={18}/>
            </RevampButton>
          </div>
        );
      })}
      {previewAwardTokens(award).some((token) => token.asset === "ckb-mainnet") && (
        <p className={styles.info}>
          Mainnet CKB is paid separately by the organizer. Contributors claim their Points in CKBoost.{" "}
          <OrganizerPayoutInfo />
        </p>
      )}
      <RevampButton
        variant="secondary"
        size="small"
        disabled={previewAwardTokens(award).length >= 3}
        onClick={() => addToken(index, name, award)}
      >
        + Add token award
      </RevampButton>
    </div>
  );
  return (
    <RewardPreviewModal
      wide
      returnFocusRef={returnFocusRef}
      title="Conclude campaign"
      description={
        step === 1
          ? "Choose winners from approved submissions for each quest."
          : step === 2
          ? "Expand a quest to set bonus points and token awards."
          : "Expand each quest to check its awards before publishing all campaign results."
      }
      onClose={onClose}
    >
      <RewardConclusionSteps step={step} onStep={setStep} />
      {step === 1 ? (
        <WinnerSelection
          initialSearch={key === "winner-search" ? "Jade" : ""}
          quests={["Multi-hop tutorial", "Payment receipt"].map((title, id) => ({
            id,
            title,
            candidates: approvedNames.map((name) => ({ user: name, name })),
          }))}
          selections={awards.map((item) => item.winners)}
          onSelect={(index, name, checked) => {
            const item = awards[index];
            const winners = checked ? [...item.winners, name] : item.winners.filter((value) => value !== name);
            patchQuest(index, { winners, ranked: item.ranked && winners.length <= 3 });
          }}
        />
      ) : (
        <div className={styles.awardColumns} data-preview="">
          <div className={styles.awardQuests}>
            {awards.map((item, index) => (
              <section className={styles.awardQuest} key={index}>
                <button
                  className={styles.accordion}
                  aria-expanded={expanded.includes(index)}
                  onClick={() => toggle(index)}
                >
                  <strong>
                    <RevampIcon name="caret-down" />
                    Quest {index + 1} · {previewQuestTitles[index]}
                  </strong>
                  <small>
                    {item.winners.length === 1
                      ? "1 winner"
                      : item.winners.length
                      ? `${item.winners.length} winners`
                      : "No winners"}
                  </small>
                </button>
                {expanded.includes(index) && (
                  <div className={styles.awardBody}>
                    {!item.winners.length ? (
                      <p className={styles.muted}>
                        {step === 3
                          ? "No awards will be published for this quest."
                          : "No winners selected for this quest. No bonus rewards will be assigned."}
                      </p>
                    ) : step === 2 ? (
                      <>
                        <div className={styles.radioGroup}>
                          <label>
                            <input
                              type="radio"
                              name={`mode-${index}`}
                              checked={!item.ranked}
                              onChange={() => patchQuest(index, { ranked: false })}
                            />
                            Same award for all winners
                          </label>
                          <label>
                            <input
                              type="radio"
                              name={`mode-${index}`}
                              checked={item.ranked}
                              disabled={item.winners.length > 3}
                              onChange={() => patchQuest(index, { ranked: true })}
                            />
                            Awards by placement
                          </label>
                        </div>
                        {item.winners.length > 3 && <p>Placements are available for up to 3 winners.</p>}
                        {item.ranked
                          ? item.winners.map((name, rank) => (
                              <div className={styles.rankAward} key={rank}>
                                <Field
                                  label={`${rank + 1}${
                                    rank === 0 ? "st" : rank === 1 ? "nd" : rank === 2 ? "rd" : "th"
                                  } place`}
                                >
                                  <RevampSelect
                                    label={`Quest ${index + 1} placement ${rank + 1} winner`}
                                    value={name}
                                    options={item.winners.map((value) => ({ value, label: value }))}
                                    onValueChange={(value) => {
                                      const winners = [...item.winners],
                                        other = winners.indexOf(value);
                                      [winners[rank], winners[other]] = [winners[other], winners[rank]];
                                      patchQuest(index, { winners });
                                    }}
                                  />
                                </Field>
                                {editAward(index, name, item.placements[rank] ?? blankPreviewAward())}
                              </div>
                            ))
                          : editAward(index, null, item.same)}
                      </>
                    ) : (
                      <PreviewSummary quest={item} />
                    )}
                  </div>
                )}
              </section>
            ))}
          </div>
          <aside className={styles.awardTotal}>
            <h3>Total quest reward bonus</h3>
            {total.valid ? (
              <>
                <strong>{total.points.toLocaleString("en-US")} Points</strong>
                {[...total.assets].map(([asset, amount]) => (
                  <strong key={asset}>
                    {units(amount)} {previewAwardLabel(asset)}
                  </strong>
                ))}
              </>
            ) : (
              <p className={styles.error}>Complete the highlighted reward values.</p>
            )}
            {total.assets.has("ckb-mainnet") && (
              <p className={styles.muted}>Mainnet CKB is paid by the organizer, outside CKBoost.</p>
            )}
          </aside>
        </div>
      )}
      {step > 1 && !total.valid && (
        <p role="alert" className={styles.error}>
          {[...new Set(total.errors)].join(" ")}
        </p>
      )}
      <div className={styles.modalActions}>
        {step > 1 && (
          <RevampButton variant="secondary" onClick={() => setStep(step - 1)}>
            Back
          </RevampButton>
        )}
        <RevampButton
          disabled={!selected || (step > 1 && !total.valid)}
          onClick={() => (step < 3 ? setStep(step + 1) : onConclude(awards))}
        >
          {step === 1
            ? "Continue"
            : step === 2
            ? "Review rewards"
            : [...total.assets].some(([asset, amount]) => asset !== "ckb-mainnet" && amount > 0n)
            ? "Fund & conclude"
            : "Publish results"}
        </RevampButton>
      </div>
    </RewardPreviewModal>
  );
}
