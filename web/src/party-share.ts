/** Share-link card for the Party tab. Pure DOM; no room state or sockets. */
import { el } from "./dom";
import { partyLinkUrl } from "./party-link";

export interface ShareHost {
  getTeam(): number[];
  speciesName(index: number): string;
  copy(text: string, btn?: HTMLButtonElement): void | Promise<void>;
}

/** Builds the "Share party link" card; the team travels in the URL hash. */
export function buildShareCard(host: ShareHost): HTMLElement {
  const shareCard = el("div", "card");
  const shareHead = el("div", "card-head");
  shareHead.append(el("span", "title", "Share party link"));
  const team = host.getTeam();
  const teamChip = el("span", "chip soft", `${team.length}/6`);
  shareHead.append(teamChip);
  shareCard.append(shareHead);

  const teamRow = el("div", "row");
  teamRow.style.marginTop = "10px";
  const names = team.map((i) => host.speciesName(i)).filter((n) => n.length > 0);
  if (names.length === 0) {
    teamRow.append(el("span", "muted", "No team picked yet. Add attackers in Counters first."));
  } else {
    for (const name of names) teamRow.append(el("span", "chip soft", name));
  }
  shareCard.append(teamRow);

  const copyBtn = el("button", "ghost", "Copy party link");
  copyBtn.type = "button";
  copyBtn.style.marginTop = "11px";
  copyBtn.addEventListener("click", () => {
    try {
      const result = host.copy(partyLinkUrl(host.getTeam()), copyBtn);
      if (result && typeof (result as Promise<void>).then === "function") {
        void (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* the host falls back to a prompt */
    }
  });
  shareCard.append(copyBtn);
  const shareNote = el(
    "p",
    "muted",
    "The team travels in the link. No account, no server, works offline.",
  );
  shareNote.style.marginTop = "8px";
  shareCard.append(shareNote);
  return shareCard;
}
