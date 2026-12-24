import { LegalPage } from "@/components/legal/legal-page";

export const metadata = { title: "Risk disclosure (draft)" };

export default function RiskDisclosure() {
  return (
    <LegalPage title="Risk disclosure" current="/legal/risk-disclosure">
      <p>
        Read this before you connect a wallet. It applies to the Sepolia testnet
        preview.
      </p>
      <h2>Test assets only</h2>
      <p>
        All assets are unbacked Sepolia test tokens with no value. Results on
        the test network, including any vault yield, say nothing about how a
        mainnet product would behave.
      </p>
      <h2>Third-party vault curators</h2>
      <p>
        Each vault is run by a named curator, not by PrigenFi or Zama. The
        curator chooses where the vault&apos;s assets go and carries the
        strategy&apos;s risks. Batcher owners can pause or close deposits and
        redemptions.
      </p>
      <h2>Keeper delays</h2>
      <p>
        Deposits and redemptions wait in a batch until an off-chain keeper
        settles it. That can take hours, and it can stall if the keeper stops.
        You can claim or quit a batch yourself as a fallback, which costs gas.
      </p>
      <h2>What stays public</h2>
      <p>
        Amounts are encrypted, but the vault you joined, the time and your
        wallet address are public on chain. Joining through a group hides which
        vault in the group holds your amount; joining a single vault does not.
      </p>
      <h2>The PrigenFi agent follows rules, not judgement</h2>
      <p>
        PrigenFi&apos;s agent drafts suggestions from fixed rules: your mandate,
        a live vault check and a stablecoin price check. It is not an AI model,
        has no yield data and cannot judge whether a deposit suits you. It can
        be wrong, and it never acts on your behalf.
      </p>
      <h2>Not quantum-safe end to end</h2>
      <p>
        Ethereum transactions and Zama&apos;s attestations use ECDSA signatures,
        which a large quantum computer could break. PrigenFi can check
        post-quantum signatures on agent proposals, but that does not protect
        your wallet or your transactions. See the readiness view on the Privacy
        page.
      </p>
      <h2>Software risk</h2>
      <p>
        PrigenFi, the vaults and the encryption services are new software. Not
        all of it has been independently audited. Bugs, outages or changes by
        third parties can make funds wait longer or become unreachable.
      </p>
    </LegalPage>
  );
}
