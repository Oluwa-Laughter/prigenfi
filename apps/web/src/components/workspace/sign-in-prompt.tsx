import Link from "next/link";
import { ArrowUpRight, Wallet } from "lucide-react";

/**
 * One consistent card for "you need to connect or sign in first". `connect`
 * means no wallet is connected; `sign-in` means a wallet is connected but
 * there is no PrigenFi session (sessions last two hours).
 */
export function SignInPrompt({
  phase,
  what,
}: {
  phase: "connect" | "sign-in";
  /** What signing in unlocks, e.g. "pause your agents and set their limits". */
  what: string;
}) {
  return (
    <div className="sign-in-prompt">
      <span className="sign-in-prompt-icon" aria-hidden="true">
        <Wallet size={20} />
      </span>
      <div>
        <strong>
          {phase === "connect" ? "Connect your wallet" : "Sign in to continue"}
        </strong>
        <p>
          {phase === "connect"
            ? `Use Connect wallet at the top of the page, then sign in to ${what}.`
            : `Sign a one-time message (not a transaction) to ${what}. Sign-in lasts two hours.`}
        </p>
      </div>
      {phase === "sign-in" && (
        <Link className="sign-in-prompt-action" href="/agents">
          Sign in <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
