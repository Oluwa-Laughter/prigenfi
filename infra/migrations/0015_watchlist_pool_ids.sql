-- Saved markets may name a pool by its 32-byte pool id (Uniswap v4 and other
-- singleton-pool designs) as well as by a 20-byte pool contract address.
-- Still public identifiers only: no positions, prices or balances.
ALTER TABLE prigenfi_market_watchlist
  DROP CONSTRAINT IF EXISTS prigenfi_market_watchlist_pair_address_check;
ALTER TABLE prigenfi_market_watchlist
  ALTER COLUMN pair_address TYPE VARCHAR(66);
ALTER TABLE prigenfi_market_watchlist
  ADD CONSTRAINT prigenfi_market_watchlist_pair_address_check CHECK (
    pair_address ~ '^0x([0-9a-f]{40}|[0-9a-f]{64})$'
  );
