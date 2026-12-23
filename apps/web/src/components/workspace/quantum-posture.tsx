import { CircleHelp, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  POSTURE_GROUPS,
  quantumPrivacyPosture,
} from "@prigenfi/shared/privacy-posture";

const COPY = {
  resistant: {
    title: "Post-quantum today",
    text: "Designed to resist known quantum attacks.",
    Icon: ShieldCheck,
  },
  "ready-to-upgrade": {
    title: "Ready to upgrade",
    text: "Keys can move to a post-quantum scheme without moving assets. Today they still use classical ones.",
    Icon: RefreshCw,
  },
  exposed: {
    title: "Still exposed",
    text: "A large enough quantum computer could forge these signatures. Most depend on Ethereum, your wallet or Zama upgrading.",
    Icon: ShieldAlert,
  },
  unknown: {
    title: "Not established",
    text: "Depends on hosting, or the vendor has not published a position.",
    Icon: CircleHelp,
  },
} as const;

/** Rendered from the reviewed cryptographic inventory; no hand-written claims. */
export function QuantumPosture() {
  const posture = quantumPrivacyPosture();
  return (
    <section aria-labelledby="quantum-posture-heading">
      <div className="ws-section-row">
        <div>
          <p className="ws-kicker">Post-quantum security</p>
          <h2 id="quantum-posture-heading">
            How ready PrigenFi is for quantum computers
          </h2>
          <p>{posture.summary}</p>
        </div>
      </div>
      <div className="quantum-posture-grid">
        {POSTURE_GROUPS.map((group) => {
          const { title, text, Icon } = COPY[group];
          return (
            <article key={group} data-group={group}>
              <h3>
                <Icon size={18} aria-hidden="true" /> {title}
              </h3>
              <p>{text}</p>
              <ul>
                {posture.groups[group].map((item) => (
                  <li key={item.id}>
                    <strong>{item.protects}</strong>
                    <span>{item.primitive}</span>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="privacy-sources">
        From PrigenFi's cryptographic inventory, reviewed {posture.reviewedAt}.
      </p>
    </section>
  );
}
