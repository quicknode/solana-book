# Chapter 17: Lending and Borrowing

Start with a commercial bank. Savers make deposits and earn interest. Borrowers take loans and pay interest. The bank sits in the middle. It collects interest from the borrowers, pays most of it to the savers, and keeps the rest. The onchain equivalent is a borrow-lend market, usually called a **lending market**. Kamino Lend, Jupiter Lend, and Save are lending markets on Solana, and lending is one of the largest categories of capital on the network.[^lending-size] The program for this chapter lives at `finance/lending`, and it has the most instruction handlers of any program in the book so far. Its interest compounds on every refresh, its collateral is marked to market, and its liquidation engine keeps the market solvent when prices move.

One word has two meanings here. This chapter's market trades stocks like NVDAx and SPCXx, which people often call "shares." **In this chapter, a share is a share of a reserve**: a token the program mints to represent your claim on a pool of deposited assets, including the interest the pool earns. The stocks are tokens like any other.

## Prices Come In by Signature: The Price Feed, Freshness, and Slots

Every valuation in this chapter multiplies an amount by a price. The prices come from price feed accounts (seeds: `"price_feed"`, the market, the mint). Each stores a signed mantissa, an exponent, the publisher's confidence band, and the slot the value was written in. That is the layout a price feed network publishes. The band is the publisher's own uncertainty: the confidence the *Offchain Truth* chapter explains. It is stored as half the width of the interval around the price, in the mantissa's units. In production the account would *be* the price feed network's own account, and the program would decode and verify it with that network's crate. In this example, `set_price()` writes the price, exponent, and band directly. Only the market owner may sign, and the test `non_owner_cannot_write_market_price_feed` checks that. Writing it directly keeps the tests deterministic and shows the trust arrangement: the program accepts a price because the market owner's private key signed it recently.

The program enforces "recently" in **slots**, the unit this price feed stamps each update in. A handler that reads a price older than 25 slots fails with `StalePriceFeed`, and one that reads a price stamped at or before the cluster's last restart fails with `PricePredatesRestart`. The *Time* chapter explains both checks. Every handler that values a reserve requires `refresh_reserve()` to have run in the same slot, and every handler that judges an obligation's health also requires `refresh_obligation()`. In practice both run earlier in the same transaction. A transaction that leaves out the reserve refresh fails with `ReserveStale`, and one that leaves out the obligation refresh fails with `ObligationStale`.

The program also refuses a price the publisher is unsure of. Each reserve's config sets `max_confidence_bps`, the widest band the reserve will still value against, as a fraction of the price. This market sets 1%. Every read of a price feed checks that `confidence × 10,000 ≤ price × max_confidence_bps`, and fails with `OracleConfidenceTooWide` when the band is wider. Both sides are multiplied out in u128, so no division truncates. The limit is inclusive: a band of exactly 1% of the price passes, and one unit wider fails. `refresh_obligation()` applies the check to every collateral and borrowed asset it values, and `borrow_obligation_liquidity()`, `withdraw_obligation_collateral()`, and `liquidate_obligation()` apply it to the price feeds they read themselves. An asset that has stopped trading, or whose price sources disagree, cannot be borrowed against, withdrawn while it backs a debt, or liquidated until the publisher posts a narrow band again.

## The Market Owner Opens the Market

Maria runs the market. Her revenue is a cut of the interest: the reserve factor set on every reserve below. She runs `initialize_lending_market()` with USDC as the quote currency. She then runs `set_price()` three times, one price feed per asset, and `initialize_reserve()` three times against those price feeds, for USDC, NVDAx, and SPCXx, each with its config. Each reserve's `borrow_accumulation_factor` starts at 1.0.

![](figures/lending-open-market.svg)

Opening the market created thirteen accounts: the market, and for each asset a price feed, a reserve, and the two accounts whose authority is the reserve.

The **lending market** account (PDA seeds: `"lending_market"`, a market ID) stores the `owner` (Maria, used only for authorization, never in the address) and the `quote_currency_mint`, the stable asset all values are measured in: USDC. Distinct market IDs give independent, risk-isolated pools.

Each asset gets a **reserve** account (PDA seeds: `"reserve"`, the market, the asset's mint). The reserve's PDA is the authority of two accounts: a **liquidity vault** holding deposited tokens, and a **share mint** whose tokens are suppliers' claims on the vault plus its accrued interest. The reserve keeps five running figures:

- `available_liquidity`, the un-borrowed pool. The program prices shares from it instead of from the vault's raw balance, so donating tokens to the vault cannot move the exchange rate.
- `share_mint_supply`.
- The `borrowed_principal` of all its loans.
- The `borrow_accumulation_factor` that every debt is multiplied by. The interest section explains it.
- `accumulated_program_fees`, Maria's cut, kept apart so it never inflates the suppliers' exchange rate.

Each reserve carries a `ReserveConfig`, with every value in basis points, and its validation rules are the credit-risk controls:

| Parameter | This market | Meaning |
| --- | --- | --- |
| `loan_to_value_bps` | 75% | How much of your collateral's value you may borrow. |
| `liquidation_threshold_bps` | 80% | The debt level at which your position becomes liquidatable. `validate()` refuses a loan-to-value above it, so you can never borrow past the point where you would be liquidated. |
| `liquidation_bonus_bps` | 5% | The liquidator's discount. `validate()` refuses a bonus the collateral could not pay at the threshold, where threshold × (1 + bonus) exceeds 100% (`LiquidationBonusUnpayable`, `rejects_unpayable_liquidation_bonus_at_initialize`). |
| `close_factor_bps` | 50% | How much of a debt one liquidation may repay. Zero is rejected, because it would make every liquidation a no-op. |
| `reserve_factor_bps` | 10% | The house's cut of interest. |
| `min/optimal/max_borrow_rate_bps` | 2% / 20% / 150% | The interest curve, kinked at `optimal_utilization_bps` (80%), which must be above 0% and below 100%. `validate()` refuses any rate above 300% a year (`BorrowRateAboveCeiling`). |
| `max_confidence_bps` | 1% | The widest confidence band the reserve will still value against, as a fraction of the price. Zero is rejected, because no live price feed reports a band of zero, so the reserve could never be valued and every obligation holding the asset would be frozen. Above 100% is rejected, as it is for the other six ratios in the table. Only the three borrow rates may exceed 100%, and this market's maximum does. |

## Supplying: Tokens In, Shares Out

Before anyone supplies, Maria makes the first deposit into each reserve herself. She runs `deposit_reserve_liquidity()` three times, with 1,001 minor units each of USDC, NVDAx and SPCXx. The NVDAx and SPCXx come from outside her standard wallet. A reserve's share token has as many decimals as its asset. The first deposit mints one minor unit of shares per minor unit deposited, less 1,000 that the program withholds and never mints: its `MINIMUM_SHARES`. So Maria holds one minor unit of each reserve's shares, and the 1,000 withheld units belong to nobody.

![](figures/lending-open-reserves.svg)

Alice has her standard 1,000 USDC and four SPCXx (SpaceX stock, $250 each). They are sitting idle, and she wants yield. She runs `deposit_reserve_liquidity()` with her 1,000 USDC. Every deposit after a reserve's first mints at the current rate: shares = amount × (share supply + 1,000) ÷ total liquidity, floored. Total liquidity is available plus borrowed (with accrued interest) minus the house's accumulated fees. The withheld 1,000 count in every conversion between shares and liquidity, which is the defense the *Constant-Product AMM* chapter builds. Without them, a lone supplier who borrows from their own reserve could inflate its shares, as the failure-modes section shows. The USDC reserve holds 1,001 minor units against 1,001 minor units of shares, one to one, so Alice receives 1,000 USDC shares. She does the same with her four SPCXx. Yield arrives through the share price: interest grows the pool while the share supply stays the same, so each share redeems for more than it did. The program keeps no per-lender interest records.

![](figures/lending-deposit-shares.svg)

## Borrowing Against Deposited Collateral

Bob needs cash but does not want to sell his five NVDAx (NVIDIA stock, $200 each). He wants $750 of liquidity while keeping his position. He calls four instruction handlers, in order:

1. `deposit_reserve_liquidity()`: his five NVDAx go into the NVDAx reserve, and he receives five NVDAx shares.
2. `initialize_obligation()`: creates his loan file.
3. `deposit_obligation_collateral()`: moves his five NVDAx shares into a collateral vault owned by his obligation. He pledges *shares*, not raw tokens, so his collateral keeps earning supplier yield while it is pledged.
4. `borrow_obligation_liquidity()`: his collateral is worth $1,000 and loan-to-value is 75%, so he may borrow up to $750 of USDC. He borrows all of it from the USDC reserve's available liquidity.

When `refresh_obligation()` values Bob's position, it rounds collateral down and debt up, so the rounding goes against him. Borrowing one unit past the allowance fails (`BorrowTooLarge`), and the test `borrow_up_to_max_ltv_then_one_more_fails` checks the boundary from both sides. Bob's NVDAx is not sold, and he gets it back once he repays.

The second step created Bob's **obligation**, his loan file. There is one obligation account per borrower per market (PDA seeds: `"obligation"`, the market, the owner). It lists collateral deposits and borrows, up to four reserves each. It also caches values (`deposited_value`, `borrowed_value`, `allowed_borrow_value`, `unhealthy_borrow_value`), and a `stale` flag forces the program to value the position again before any handler judges its health. Once it holds no collateral and no debt, its owner can close it with `close_obligation()` and take its rent back. The handler refuses one that still holds either, with `ObligationNotEmpty`.

![](figures/lending-borrow-ltv.svg)

![The gap between the debt and the threshold is Bob's headroom before a price move makes him liquidatable.](figures/lending-borrow-ltv-headroom.svg)

## Shorting an Asset by Borrowing It

Carol thinks SpaceX is overvalued and wants to profit if it falls. Her trade is the classic short, and a lending market is where shorts are built: borrow the asset, sell it immediately, and owe *the asset* rather than dollars. She deposits 1,000 USDC as collateral (via shares and an obligation, like Bob) and borrows three SPCXx at $250 each. That is $750, the maximum her collateral allows. She sells them elsewhere for $750 cash.

![](figures/lending-short-collateral.svg)

If SpaceX falls, she buys the three tokens back cheaper and keeps the difference. If SpaceX rises, her debt rises with it and her collateral does not. Above about $266.67 an SPCXx, her debt passes $800, 80% of her collateral, and she can be liquidated.

![](figures/lending-short-borrow.svg)

## Interest: One Index, No Transfers

Weeks pass, and the loans accrue interest without a single token moving. The program tracks that interest with the **borrow accumulation factor**.

It is one number per reserve, and it only grows. The program writes 1.0 as 10^18. At that scale a single second's interest does not truncate to zero, and the factor stays far below u128's maximum. The math uses only u128, the scale constant, and two rounding helpers. On every `refresh_reserve()`, the program computes the current borrow rate, multiplies it by the seconds elapsed, and grows the factor: new factor = old factor × (1 + rate per second × elapsed seconds). The utilization, the rate and the new factor each round up, so interest rounds against the borrower (`accumulation_factor_rounds_up_against_the_borrower`). Each obligation stores its borrow as `borrowed_principal`: the amount borrowed divided by the factor at the moment of borrowing, rounded up. A live debt is that principal times the current factor, rounded *up*, because debt rounds against the debtor. The program never visits loans one by one. Interest moves no tokens until a borrower repays or a supplier redeems, like the unsettled balances in the *Order Book Exchange* chapter, but across time instead of across fills.

The rate itself comes from a **kinked utilization curve**. Utilization is borrowed ÷ (available + borrowed). Below the kink at 80% utilization, the rate rises slowly from 2% toward 20% APR. Above it, when nearly everything is lent out, the rate rises steeply toward 150%, which pushes borrowers to repay and attracts new suppliers with yield.

Those percentages are annual, and the accrual is per second, so the conversion divides by the seconds in a year. The seconds elapsed are the Clock's timestamp minus the one the reserve stored at its last accrual, `last_accrual_timestamp`. When `update_reserve_config()` changes the curve, it first accrues interest at the old rates, so the seconds already elapsed are charged at the rates that applied to them.

Of the interest that accrues, the program sets aside the reserve factor (10%) in `accumulated_program_fees`. It rounds that amount up, against the suppliers. The rest belongs to the suppliers through the rising share price.

![](figures/lending-rate-curve.svg)

## The Shorted Asset Rallies and the Position Becomes Liquidatable

Prices also move over time. SPCXx rallies from $250 to $300, and the price feed reports it. Carol's loan has accrued a little interest by now. The numbers below leave it out, so her debt is the three tokens she borrowed. Carol's debt is now 3 × $300 = $900 against $1,000 of collateral, and her liquidation threshold is 80%: $800. Her `borrowed_value` exceeds her `unhealthy_borrow_value`, and the market will now pay anyone to fix that.

## A Liquidator Closes the Gap, Twice

Dave watches for positions he can liquidate. He buys 1.5 SPCXx for $450 of his USDC and runs `liquidate_obligation()`. It repays that much of Carol's SPCXx debt and gives him her USDC collateral at a 5% bonus. The handler enforces four rules:

- A healthy obligation cannot be liquidated: the handler rejects it with `ObligationHealthy` (checked by `healthy_obligation_cannot_be_liquidated`). A liquidator chooses only among positions already past the liquidation threshold.
- The **close factor** caps one liquidation at 50% of the debt, and a repayment above it is reduced to it. Dave repays 1.5 SPCXx ($450).
- The **bonus** pays him for the service: he seizes $450 × 1.05 = $472.50 of Carol's collateral, paid in USDC shares. Every step of the conversion is floored, in the borrower's favor.
- A seizure larger than the collateral fails the whole call with `LiquidationTooLarge` instead of being silently capped, because a silent cap would make the liquidator pay full price for less collateral (checked by `over_seizing_liquidation_rejected_smaller_succeeds`).

Carol is still slightly unhealthy, so Dave buys another 0.75 SPCXx for $225 and liquidates again. He repays half of the remaining 1.5 SPCXx debt and seizes $236.25. Her loan is healthy again. It is still hers, and her own collateral paid part of it down. Across both passes Dave repaid $675 of debt and collected $708.75, a $33.75 profit: 5% for keeping the market solvent.

![](figures/lending-liquidation.svg)

![](figures/lending-liquidation-second-call.svg)

![](figures/lending-liquidation-health.svg)

## Cranks: Maintenance Anyone May Run

Interest must accrue and cached valuations must refresh before a handler can rely on them. That work goes to a **crank**: an instruction handler that anyone may call and that is safe to call at any time. A crank makes keeping the market's state current a permissionless job, not one only the operator can do. This program's cranks are `refresh_reserve()` and `refresh_obligation()`. A handler that values a reserve or judges an obligation refuses a stale one, so each user's transaction runs the refreshes first, before its own instruction. A reserve nobody uses accrues nothing until its next refresh, which charges all the seconds since the last one. A good crank has two properties:

- **Permissionless: the handler checks state, not identity.** If the work is valid, anyone's signature will do. Both refreshes bring interest and cached valuations up to date for whoever asks, with no special signer. If maintenance needed the operator's signature, the market would stop for everyone whenever the operator was away. Anyone can run the crank, so a crank that moves funds must calculate their destination from information the program stores in its own accounts, and never pay the signer. A crank that pays whoever called it lets strangers claim its funds.
- **Idempotent: a no-op succeeds.** Calling the crank when there is nothing to do succeeds: refreshing an already-fresh reserve rewrites the same numbers. A client can put it in every transaction, and it never fails for lack of work.

![](figures/crank-loop.svg)

## Repayment, Fees, and Yield: Everyone Settles Up

After five weeks, Bob no longer needs the cash. The USDC reserve's factor has grown to about 1.01, and the walkthrough and its figures take it as exactly 1.01, so his $750 debt has become $757.50. He runs `repay_obligation_liquidity()`. Anyone may repay any obligation, so there is no owner check. A repayment above the debt is reduced to the debt, and any sub-unit of principal stays with the borrower instead of being forgiven by rounding.

![](figures/lending-repay.svg)

Then `withdraw_obligation_collateral()` releases his NVDAx shares. Bob owes nothing now, so the handler reads no price and needs no refresh: a borrower with no debt can take their collateral out while the price feed is stale or silent. While a debt remains, the withdraw math rounds *up* the borrow power being removed, so rounding can never let a withdrawal pass the health check by a sub-unit. Bob's withdrawal empties his collateral vault, so the handler moves the vault's whole balance to him and closes it, returning the rent he paid when it was created. A liquidation that seizes all of one reserve's collateral closes that vault too, but puts its rent into the obligation account. That way the liquidation takes no account the borrower controls and nothing the borrower does to their wallet can make it fail. `close_obligation()` later returns that rent to the owner along with the obligation's own rent. If a liquidation leaves an obligation with debt and no collateral, the obligation stays open until someone repays the debt, since `close_obligation()` refuses while debt remains (`close_obligation_refused_while_debt_remains_after_full_liquidation`).

![](figures/lending-withdraw-collateral.svg)

`redeem_reserve_collateral()` then turns the shares back into his five NVDAx.

![](figures/lending-redeem-collateral.svg)

Maria runs `collect_program_fees()` whenever she likes and receives the accumulated 10% of interest, about 75 cents. `NothingToCollect` refuses a collection when nothing is owed, and `program_fees_accrue_and_owner_can_collect` covers the flow.

![](figures/lending-collect-fees.svg)

Alice leaves her SPCXx position in place and takes her USDC yield: `redeem_reserve_collateral()` burns her 1,000 shares for about $1,003.38. That is her 1,000 USDC plus about $3.38, her half of the supplier interest, since she supplied half the USDC reserve alongside Carol's collateral deposit.

![](figures/lending-redeem-yield.svg)

The final balances are:

- **Alice**: about $3.38 for five weeks of otherwise idle capital.
- **Bob**: five weeks of liquidity for about $7.50, and he kept his stock.
- **Carol**: $1,000 became about $816.25, most of it lost to the price moving against her short, $33.75 of it paid to Dave.
- **Dave**: $33.75 for repaying $675 of Carol's debt.
- **Maria**: $0.75, her 10% of the interest on Bob's loan (Carol's loan is left out, as above).

## The Math: Two Rounding Helpers and a Rule

Every number in this program goes through `mul_div_floor()` or `mul_div_ceil()`. Both take u128, multiply before they divide, and use checked arithmetic throughout. The *Arithmetic of Money* chapter sets the rule for which to use. Quantities favorable to the user round down. Debt and the interest that grows it round up, and so does the borrow power a withdrawal removes.

Because every division rounds this way, the market never loses a minor unit to rounding. `deposit_redeem_round_trip_creates_no_value` runs fifty deposit-and-redeem round trips of 777,777,777 minor units against a reserve whose exchange rate a tenth of a year's interest has moved off one-to-one, and asserts after each that the supplier holds no more than they started with.

## The Invariants: What Keeps the Market Solvent

- Total liquidity = available + borrowed-with-interest − the house's accumulated fees, and the share supply plus the 1,000 withheld shares is a claim on exactly that. A donation into the vault changes none of those three terms (`raw_token_donation_does_not_inflate_exchange_rate`).
- No borrow or withdrawal may leave an obligation past its allowed borrow value, and every valuation is fresh (same slot) or refused.
- Loan-to-value ≤ liquidation threshold in every valid config, so there is always a buffer between the most you can borrow and the point you can be liquidated.
- The factor never decreases.
- Liquidation touches only an unhealthy position, repays at most the close factor of one debt per call, and pays the liquidator at most the bonus.

## The Failure Modes: The Liquidation Engine Is Only as Good as Its Prices

- **A wrong price makes every number wrong.** Every health check multiplies by the price feed, so a bad price means wrong collateral values, wrong debts, and liquidations that should not happen. This program refuses stale prices (`borrow_with_stale_price_feed_is_rejected`), refuses prices whose confidence band is wider than the reserve's `max_confidence_bps` (`borrow_against_collateral_priced_with_a_wide_band_is_rejected`, `borrow_of_a_token_priced_with_a_wide_band_is_rejected`), and lets only the market owner write them (`non_owner_cannot_write_market_price_feed`). Manipulated prices have caused losses of more than $100 million on real markets (the price-manipulation section of the *Adversary* chapter covers Mango Markets).
- **Skipping the refresh** would let handlers judge positions on old values. `ReserveStale`, `ObligationStale`, and `borrow_without_obligation_refresh_is_rejected` prevent it.
- **Cross-market smuggling**: the program refuses an obligation in one market that pledges reserves from another (`MarketMismatch`, `cross_market_reserve_is_rejected`).
- **Dangerous configurations are rejected at write time**: LTV above threshold, zero close factor, misordered rate curves, a rate above 300% a year, a confidence limit of zero or above the price (`rejects_ltv_above_liquidation_threshold`, `rejects_misordered_interest_rate_curve`, `rejects_borrow_rate_above_ceiling_on_update`, `rejects_zero_confidence_limit`, `rejects_confidence_limit_wider_than_the_price`). `update_reserve_config()` also refuses a lower liquidation threshold with `RiskLimitLowered`, so an update cannot lower the liquidation threshold under an open borrow (`rejects_lowering_liquidation_threshold`). It accepts a lower loan-to-value, down to zero to stop new borrowing (`accepts_lowering_loan_to_value`).
- **Share inflation through the reserve's own borrowing.** Total liquidity counts interest owed on borrows, and a supplier may borrow from the reserve they supply. The attacker is the only supplier of an empty reserve, holding a single minor unit of its shares, and borrows one minor unit from it against collateral in another reserve. Debt rounds up, so a second of interest makes that debt two minor units, and the attacker's unit of shares is worth two without anything being minted. From there, deposits and redemptions push the share price higher, because both round in the pool's favor and the attacker owns the whole pool. Once that unit is worth about 690 USDC, a 1,000 USDC deposit mints one unit of shares, and the attacker's unit redeems half the pool. `inflating_shares_through_own_borrow_does_not_pay` runs this on the default rate curve, and the attacker repays the loan and leaves no bad debt. Without the withheld shares the attacker would keep about 155 USDC of the victim's deposit. With them, the attacker's unit is one of 1,001, and nearly everything the rounding leaves behind goes to shares nobody can redeem. The test asserts that the attacker ends with no more than they started with and the victim gets back at least 99.9% of the deposit. A reserve whose suppliers have all left keeps the 1,000 minor units behind the withheld shares, and the next deposit is priced against them instead of starting the reserve over (`sole_supplier_leaves_the_minimum_behind`).
- **Self-liquidation** is allowed (`owner_can_liquidate_their_own_obligation`): it is possible only while the obligation is unhealthy, and the owner gains nothing from it.

## Testing Considerations

The suite is organized by risk, one file per class. Rounding comes first: the round-trip-creates-no-value invariant, and the withdraw-at-the-boundary-then-one-more-unit test, which tests both sides of the boundary. Then deposits and redemptions, including the share-inflation attack and a first deposit too small to clear the withheld shares. Then interest over time (moving the clock forward to make weeks pass). Then liquidation: healthy rejected, unhealthy corrected with bonus and close factor, over-seizure refused, and a seizure of all the collateral (`seizing_all_collateral_closes_the_vault_into_the_obligation`, `close_obligation_after_full_liquidation_returns_both_rents_to_the_owner`). The borrowing tests cover the loan-to-value boundary, a skipped obligation refresh, a stale price, a price from before a restart, and a confidence band too wide on the collateral or on the borrowed token; `confidence_band_at_the_limit_passes_and_one_unit_over_fails` checks the band from both sides of the limit. `debt_free_withdraw_needs_no_price_and_no_refresh` and `withdraw_after_full_repay_needs_no_price` let the price go stale and take the collateral out anyway, and `withdraw_with_debt_is_refused_while_the_price_is_stale` checks the other side. Closing has its own file: an obligation closes only when empty and only for its owner (`close_obligation_with_collateral_is_refused`, `close_obligation_with_debt_is_refused`, `non_owner_cannot_close_obligation`), a full withdrawal closes the vault and returns its rent (`full_withdraw_closes_the_vault_and_returns_its_rent`), and shares donated to the vault cannot keep it open (`donated_shares_cannot_keep_the_vault_open`). Reserve configuration has its own file (the tests listed under failure modes). The security tests cover cross-market and unauthorized-price attempts. Every test calls the program's own handlers, and each action puts its refresh instructions in the same transaction, as a production client would.

## What You Learnt from Building the Lending Market

A commercial bank has four parts: pooled deposits earning a rate, loans against collateral marked to market, a margin call when the mark moves, and a spread for the house. This chapter built all four out of accounts at PDAs, one growing index, two rounding helpers, and a price feed only the market owner may write. The loan officer became a loan-to-value check. The risk committee became `ReserveConfig::validate()`, which refuses dangerous parameters. The margin clerk became any bot willing to claim a liquidation bonus, and the bank's interest ledger became a single number that only grows.

Six concepts came out of the lending market:

- **Shares as the yield mechanism.** Yield arrives as a rising share price, so the program keeps no per-lender records and needs none.
- **The accumulation factor.** Every debt is computed from one growing index per reserve. The same structure prices any claim on a growing pool.
- **Valuation that rounds against the borrower.** Collateral rounds down, and debt and interest round up.
- **Liquidation as a paid correction.** The bonus pays the liquidator; `ObligationHealthy` rejects any position not already past the threshold.
- **Cranks.** Permissionless, idempotent maintenance that pays funds only to destinations read from stored state, run by each client before its own instruction.
- **Refreshes in the same transaction.** No handler values anything it has not refreshed in the same slot.

In the *Managed Fund* chapter we will build a fund: investors deposit into a pool of assets, and a manager trades that pool on their behalf. The lender in this chapter protects itself from its borrowers. The fund has to protect its investors from its own manager.

[^lending-size]: [defillama.com/chain/solana](https://defillama.com/chain/solana) ranks Solana's categories by the value locked in them. Where lending sits in that ranking moves with the market.
