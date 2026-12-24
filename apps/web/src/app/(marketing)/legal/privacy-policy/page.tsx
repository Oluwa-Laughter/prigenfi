import { LegalPage } from "@/components/legal/legal-page";

export const metadata = { title: "Privacy policy (draft)" };

export default function PrivacyPolicy() {
  return (
    <LegalPage title="Privacy policy" current="/legal/privacy-policy">
      <h2>What stays private</h2>
      <ul>
        <li>
          The amount you deposit into a confidential vault. It is encrypted in
          your browser with Zama&apos;s FHE before it leaves, and
          PrigenFi&apos;s server never receives it.
        </li>
        <li>
          Your confidential balances. They are decrypted only in your browser,
          after you sign a permit, and are never sent to PrigenFi, to agents or
          to analytics.
        </li>
      </ul>
      <h2>What is public</h2>
      <ul>
        <li>
          Your wallet address and its full transaction history on Sepolia.
        </li>
        <li>
          Which vault, batcher and batch you joined, when, and the gas you paid.
          Anyone can see these on a block explorer.
        </li>
        <li>
          Public test-token amounts before you shield them, and after you
          unshield them.
        </li>
      </ul>
      <h2>What PrigenFi stores</h2>
      <ul>
        <li>
          Your wallet address and chain, and a hashed sign-in session in a
          secure cookie. For smart-contract wallets, an encrypted copy of the
          sign-in message so the session can be checked again.
        </li>
        <li>
          Your mandate (vaults, size hint, frequency, expiry), your agents and
          their settings, proposals with their reasons and sources, your
          decisions, and notifications.
        </li>
        <li>
          Public facts about transactions you link to a proposal: hash, block,
          contract and batch number. Never an amount.
        </li>
        <li>
          If you add a webhook: its address and an encrypted signing secret.
        </li>
        <li>
          Short-lived rate-limit counters, keyed by a one-way hash rather than
          your IP address or wallet.
        </li>
      </ul>
      <p>
        Server logs hold event names, counts and short error codes. They are
        built to leave out amounts, tokens, signatures and full wallet
        addresses.
      </p>
      <h2>Services that see your requests</h2>
      <ul>
        <li>
          Your wallet provider and the Sepolia RPC providers used by your wallet
          and by PrigenFi&apos;s server.
        </li>
        <li>
          Zama&apos;s relayer, which helps encrypt and decrypt. It sees
          encrypted values and your public address, not plaintext amounts.
        </li>
        <li>
          DEX Screener, which receives public market searches (token names and
          addresses), never your goals or balances.
        </li>
        <li>
          GeckoTerminal, which receives the pool and token addresses whose price
          history you open. PrigenFi&apos;s server makes that request, so
          GeckoTerminal does not see your browser or wallet.
        </li>
        <li>
          Agents you connect yourself, which see what their tools return: public
          market data, your mandate and your proposals.
        </li>
      </ul>
      <h2>Cookies</h2>
      <p>
        One strictly necessary sign-in cookie. No advertising or analytics
        cookies.
      </p>
      <h2>Still to be decided (for legal review)</h2>
      <ul>
        <li>The data controller, contact address and legal basis.</li>
        <li>Retention periods and how to request deletion or a copy.</li>
        <li>Hosting location and international transfers.</li>
      </ul>
    </LegalPage>
  );
}
