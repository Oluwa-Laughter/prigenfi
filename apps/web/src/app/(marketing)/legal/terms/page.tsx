import Link from "next/link";
import { LegalPage } from "@/components/legal/legal-page";

export const metadata = { title: "Terms of use (draft)" };

export default function Terms() {
  return (
    <LegalPage title="Terms of use" current="/legal/terms">
      <h2>What PrigenFi is today</h2>
      <p>
        PrigenFi is a preview that runs on the Ethereum Sepolia test network
        only. It helps you set limits for software agents, review the
        suggestions they make, and sign deposits into third-party confidential
        vaults from your own wallet. It does not run on Ethereum mainnet and
        handles no real money.
      </p>
      <h2>Test assets have no value</h2>
      <p>
        Tokens shown in PrigenFi, such as cUSDC and cUSDT, are unbacked test
        tokens on Sepolia. They cannot be redeemed for real dollars or any other
        asset. Any yield shown by a test vault says nothing about real returns.
      </p>
      <h2>You keep control of your wallet</h2>
      <ul>
        <li>
          PrigenFi never holds your funds and never asks for your seed phrase or
          private key. Every transaction is signed by you, in your own wallet.
        </li>
        <li>
          Signing in with your wallet proves the account is yours. It does not
          give PrigenFi or any agent permission to spend.
        </li>
        <li>
          Approving a proposal records that you agree with it. It is not a
          signature or a transaction, and nothing moves until you sign a deposit
          yourself.
        </li>
      </ul>
      <h2>Agents only suggest</h2>
      <p>
        PrigenFi's own agent follows fixed rules; it is not an AI model. Agents
        you connect yourself are run by you or by a third party you choose. No
        agent can sign, approve tokens or move funds through PrigenFi.
        Suggestions are not investment advice, and you decide whether to act on
        them.
      </p>
      <h2>Third parties</h2>
      <p>
        Vaults are run by named third-party curators. Deposits settle through
        batchers and keepers operated by Zama and those partners, and market
        data comes from DEX Screener and GeckoTerminal. PrigenFi does not
        control these services and is not responsible for their availability,
        settlement times or results. See the{" "}
        <Link href="/legal/risk-disclosure">risk disclosure</Link>.
      </p>
      <h2>No warranty</h2>
      <p>
        The preview is provided as is, without any warranty. Features may
        change, stop working or be removed. The smart contracts and services
        PrigenFi uses have not all been independently audited.
      </p>
      <h2>Open source and patents</h2>
      <p>
        PrigenFi&apos;s own code is released under the MIT licence. It relies on
        Zama libraries whose licence grants no patent rights; commercial use of
        Zama&apos;s technology needs a separate patent licence from Zama. See
        the <a href="/third-party-licenses.txt">third-party licences</a>.
      </p>
      <h2>Still to be decided (for legal review)</h2>
      <ul>
        <li>The legal entity offering the service and its contact address.</li>
        <li>Eligible users, age limits and excluded countries.</li>
        <li>Governing law, dispute resolution and liability limits.</li>
        <li>How changes to these terms are announced.</li>
      </ul>
    </LegalPage>
  );
}
