# Chapter 20: Perpetual Futures

Alice thinks NVIDIA is about to have a good quarter. She could buy NVDAx and wait, but she wants more exposure than her 1,000 USDC buys. Bob thinks the run is over and wants to profit if NVIDIA falls, which he cannot do by owning the stock. A **perpetual future** serves them both. It is a contract that pays the price movement of an asset, long or short, with leverage. Neither trader ever holds the asset, and unlike a traditional future the contract has no expiry date. Perpetuals trade more volume than any other product in crypto.[^perps-volume] Building one uses everything this book has covered: tokens, PDAs, vault custody, pool shares, offchain truth, liquidation, time, and arithmetic that must round the right way under leverage.

The program lives at `finance/perpetual-futures` in the companion repository. It follows the pool-as-counterparty design of Jupiter Perpetuals rather than an order-book design like Drift. It has no matching engine and no resting orders, and one liquidity pool is on the other side of every trade.

## The Pool Is the Other Side of the Trade

In the *Order Book Exchange* chapter, every buyer met a seller: Carol's ask crossed Bob's bid, and the program only recorded the result. A perp that trades against a pool has no orders to match. **Liquidity providers fund one pool, and the pool is the counterparty to every position.** When a trader wins, the pool pays. When a trader loses, the pool keeps the loss. So the LPs hold the opposite of the traders' net position: short NVDAx while more traders are long, long while more are short. An LP's return is the losing traders' losses minus the winning traders' profits, plus the net funding described below. The open and close fees do not go to the LPs: half of each goes to the pool's creator and half to an insurance fund.

So the program has to check that the pool can pay every winner, at every moment, **without iterating over the open positions**. A program that must touch every position to check its own solvency no longer fits in a transaction once it has enough of them.

![](figures/perps-counterparty.svg)

## Creating the Market, Where the Parameters Are Checked Against Each Other

Maria creates the pool and is its `authority`. Her revenue is the share of the open and close fees that accrues to `program_fees`, and the program gives her no way to take anyone's collateral. She calls `initialize_pool()` with the market's risk parameters:

- 10 basis-point open and close fees, half of each paid into an insurance fund,
- a 10% initial margin and a 5% maintenance margin,
- a 1% liquidation fee,
- a 1% cap on oracle confidence and a 20% band around the pool's average price,
- and a 10-slot profit warm-up.

The funding rate is set here too, and no handler can change any of them once the pool exists.

The two margins are the two collateral thresholds every leveraged venue has, measured as a share of the position's size:

- The **initial margin**, `initial_margin_bps`, is what a trader must have to open a position. A 10% initial margin means a 5,000 USDC position needs at least 500 USDC of collateral left after the open fee.
- The **maintenance margin**, `maintenance_margin_bps`, is the lower threshold an open position must stay above. When that position's equity falls to 250 USDC, 5% of its size, anyone may liquidate it.

The initial margin and the **maximum leverage** are the same rule stated two ways. Maximum leverage is one divided by the initial margin, so a 10% initial margin is 10x and a 5% initial margin would be 20x. Traders usually quote the leverage. The program stores the margin, so both thresholds are in the same unit. The gap between the two margins is the room a new position has before it can be liquidated, so `initialize_pool()` refuses an initial margin at or below the maintenance margin with `InitialMarginNotAboveMaintenance` (checked by `test_initialize_pool_rejects_initial_margin_at_or_below_maintenance`).

The handler validates each parameter against `BASIS_POINTS_DENOMINATOR`. A second cross-check requires `maintenance_margin_bps` to exceed `close_fee_bps`. Otherwise a position could be too healthy to liquidate but unable to pay its own close fee. Neither `close_position()` nor `liquidate_position()` would accept it, and its owner would have no way to get their collateral out. The test `test_initialize_pool_rejects_close_fee_at_or_above_maintenance_margin` checks it.

![](figures/perps-create-pool.svg)

This one transaction created the three accounts the market needs.

The **pool** account lives at a PDA with seeds `"pool"`, the collateral mint, and the price feed, so one market exists per collateral-and-price-feed pair. Its struct, `Pool`, carries the risk parameters set at creation (`initial_margin_bps`, `maintenance_margin_bps`, `open_fee_bps`, `close_fee_bps`, `liquidation_fee_bps`, `max_confidence_bps`, `max_price_deviation_bps`, `insurance_fee_bps`, `profit_warmup_slots`, `funding_rate_per_second`) and the live accounting fields:

- `liquidity`: what the LPs own. It grows with deposits, trader losses, and funding the heavier side pays; it shrinks with withdrawals, trader profits, and funding paid to the lighter side.
- `total_collateral`: traders' collateral held for open positions. It is tracked separately from `liquidity` because it belongs to the traders, not the LPs.
- `program_fees`: Maria's accrued fees, also tracked separately.
- `insurance_fund`: the share of every open and close fee set aside to pay losses larger than a position's collateral, and profits larger than `liquidity`.
- `long_size` and `short_size`: the total size of the open positions on each side. `long_size_scaled` and `short_size_scaled`: the same totals with each position's size divided by its entry price, which lets the pool mark every open position at once.
- `cumulative_funding` and `last_funding_timestamp`: the funding index.
- `average_price`, `last_oracle_price` and `average_price_timestamp`: the pool's own running average of the oracle's price, described below.

The pool is the mint authority of the **LP share mint** (seeds `"lp_mint"` and the pool) and the token authority of the **custody vault** (seeds `"vault"` and the pool), and signs for both with its own seeds. The vault is a single token account holding LP liquidity, trader collateral, and fees together, and the four ledger fields, `liquidity`, `total_collateral`, `program_fees`, and `insurance_fund`, record how much of it belongs to whom. As in the *Fundraiser* chapter, no check reads the vault balance; every amount a handler compares comes from those fields.

## Liquidity Providers Fund the Pool and Get Shares Priced at Mark

Carol is a liquidity provider. She calls `add_liquidity()` with her whole 1,000 USDC. She is the first depositor, so her shares are her deposit minus `MINIMUM_LIQUIDITY`. That is 1,000 minor units, a tenth of a cent, which the pool withholds and no one will ever own. This is the first-depositor defense the *Constant-Product AMM* chapter built, with a minimum ten times that chapter's 100. `add_liquidity()` and `remove_liquidity()` both count the withheld shares in the supply they divide by, so the withheld shares' part of the pool is never withdrawn. The *Managed Fund* chapter defends against donations by ignoring them. This pool does that too: it prices shares from tracked state rather than the vault balance. It also withholds the minimum, because its own traders can raise `liquidity` without a donation, as the failure modes below show.

![](figures/perps-add-liquidity.svg)

Later deposits mint shares priced against **assets under management** (AUM) marked to market, rather than against the vault balance or `liquidity` alone. That value is `liquidity` minus the traders' current unrealized profit, or plus their unrealized loss. If the share price ignored open positions, a provider could withdraw at full value while traders were winning and leave Carol to pay their profit. A depositor could also buy in cheap while traders were losing. Marking AUM makes entering and leaving the pool fair at any moment. Both `add_liquidity()` and `remove_liquidity()` also take a minimum-out argument. If the price moves between signing and execution and the result falls below that minimum, the transaction fails with `SlippageExceeded`.

Eleven more providers deposit after Carol over the morning, and the pool opens for trading with 12,000 USDC of liquidity.

`remove_liquidity()` makes one extra check: a withdrawal can never take more than `liquidity`, the tokens the LPs own, even when traders' unrealized losses make the shares worth more. A larger withdrawal fails with `InsufficientLiquidity` (checked by `test_remove_liquidity_capped_at_liquidity`). An unrealized loss is still part of the trader's collateral, not of `liquidity`, so Carol cannot take it out until the losing trader settles it.

## The Price Comes From Outside, So Every Handler Checks It Before Using It

Every trading and liquidity handler begins the same way. It reads the oracle, validates it, accrues funding, and updates the pool's average of the price. The pool records three things about its price feed at creation: the account, `oracle_feed`; the program that owns it, `price_feed_program`, read from the account's owner at that moment; and its decimal scale, `oracle_scale`. The price feed is an oracle's published price, as the *Offchain Truth* chapter describes. In the companion repository the price feed is `mock-price-feed`, a program labeled not-for-production. Its authority sets the price with `set_price()`, so the tests can move it. In production the price feed is a real price feed network's account, decoded and verified with that network's own crate. Either way the program runs seven checks on what it reads, in order:

- the price feed account is owned by the program the pool recorded (`PriceFeedNotFromOracle`), checked before any of it is decoded, so an account laid out like a price feed but written by another program is never read as a price,
- the account is long enough to contain a price (`OracleDataTooShort`),
- the price is positive (`NonPositivePrice`),
- the price feed's decimal scale equals the one the pool recorded at creation (`OracleScaleMismatch`), so a price feed migration cannot shift every price by powers of ten,
- the price is no older than `MAX_PRICE_STALENESS_SLOTS`, 150 slots (`StalePrice`),
- the price was stamped after the last cluster restart (`PricePredatesRestart`), the check the *Time* chapter asks of every freshness window,
- and the price feed's confidence band, divided by the price, is within `max_confidence_bps` (`OracleConfidenceTooWide`).

With leverage, a stale price lets anyone trade this market against a live one elsewhere at no risk. The tests `test_open_rejects_price_feed_from_another_program`, `test_stale_price_rejected`, `test_open_rejects_price_from_before_a_restart` and `test_wide_oracle_confidence_rejected` check the first refusal and the last three.

## The Pool Averages the Price Itself, and Trades Only Near the Average

The seven checks refuse a price from the wrong program, or one that is malformed, stale, or uncertain. A price feed can also publish a confident, fresh price that is wrong, because someone pushed the markets it reads from for minutes at a time. The Mango Markets push in the *Adversary* chapter took about half an hour. The pool cannot tell such a price from a real one, but it can refuse a sudden jump. It keeps its own time-weighted average of the oracle's price, in `average_price`, and refuses to trade at a price too far from it.

The average updates every time a handler reads the oracle. `last_oracle_price` holds the price seen at the previous read, and the program assumes that price held until now:

- The weight is the time elapsed since `average_price_timestamp`, capped at `PRICE_AVERAGE_WINDOW_SECONDS` (600 seconds).
- The average moves toward `last_oracle_price` by that weight's share of the window: (`last_oracle_price` − `average_price`) × weight ÷ 600, multiplied before dividing.
- Then the price just read becomes `last_oracle_price`, and the timestamp becomes now.

A price starts counting only when it is read. A manipulated price moves the average only for the seconds until the next read, whatever price that read sees. A read of the real price six seconds later limits the movement to 6/600 of the gap. `test_one_manipulated_read_after_idle_does_not_move_average` leaves the pool idle for 15 minutes, reads a price of $160, and asserts the average is still exactly $100.

`open_position()`, `close_position()`, `add_liquidity()` and `remove_liquidity()` compare the oracle's price with the stored average before updating the average with it. A price more than `max_price_deviation_bps` from the average, 20% in this pool, fails with `PriceOutsideBand` (checked by `test_open_rejected_when_oracle_jumps_outside_band`, `test_close_rejected_when_oracle_jumps_outside_band` and `test_liquidity_changes_rejected_when_oracle_jumps_outside_band`).

`liquidate_position()` updates the average without the band check. Positions go underwater in a real crash. If liquidations waited for the average to catch up, the losses in the LPs' pool would grow while they waited. `test_liquidation_runs_outside_band` checks that a liquidation succeeds where a close at the same price is refused.

After a real price move, the average has to catch up before anyone can trade again. Anyone may call `update_price_average()`, which reads and checks the oracle, accrues funding, and updates the average, with no band check. Each call as time passes moves the average toward the new price. `test_price_average_catches_up_after_genuine_move` moves the price to $130 and calls it every two minutes, and trading reopens on the third call, with the average at $110.80. Traders who want to trade and LPs who want to withdraw both have a reason to call it.

## Opening a Long Sets Nothing Aside

Alice goes long first. She calls `open_position()` with side Long, 1,000 USDC collateral, 5,000 USDC size, and an acceptable-price bound. The bound is her slippage check: a long opening above it fails with `SlippageExceeded`. Size five times her collateral means **5x leverage**: every 1% move in NVDAx moves her equity by about 5%. The handler charges the open fee on **notional size, not collateral**. The notional size is the full exposure the position controls. 10 basis points of 5,000 is 5 USDC, so her working collateral is 995. Fees scale with exposure because the pool underwrites the exposure, not the deposit. The handler's last check is the **initial margin**: net collateral must be at least `initial_margin_bps` of the size. 10% of 5,000 is 500, and her 995 passes. With her 1,000 USDC the largest position she can open is about 9,900 USDC, since the fee rises with the size. Anything larger fails with `InitialMarginNotMet` (checked by `test_open_rejects_position_below_initial_margin`).

The pool sets nothing aside for her, and the size of the pool does not limit the size of her position (`test_open_allowed_without_full_backing`). When she closes, the haircut described below decides whether the pool can pay her profit. Her 5 USDC fee is split by `insurance_fee_bps`: half, 2.50, goes to `program_fees` for Maria and half to `insurance_fund`. The handler also records the slot the position opened in, `entry_slot`, for the profit warm-up.

Her transaction ends with the only token movement: 1,000 USDC from Alice's token account into the vault.

![](figures/perps-open-position.svg)

Bob opens the opposite position, a short, the same way: 1,000 collateral, 5,000 size, entry $100, and another 5 USDC fee, split the same way.

![](figures/perps-open-short.svg)

Each open creates a **position** account at a PDA with seeds `"position"`, the pool, the owner, and the side (`"long"` or `"short"`), so a trader can hold at most one long and one short per market. The `Position` struct is a snapshot taken at open: `collateral` (net of the open fee), `size` (the notional exposure), `entry_price`, `size_scaled` (size divided by entry price, kept at `SIZE_PRECISION` fixed point), and `entry_funding` (the funding index at entry). The program can work out everything it needs to settle the position from these fields plus the current price. That makes settlement **account-local**: closing or liquidating one position touches one position. Each open adds its `size_scaled` to its side's accumulator.

## Funding Is a Fee the Heavier Side Pays

A perpetual never expires, so a venue charges **funding**: a periodic payment from the **heavier side**, the one with more open interest. This program implements funding in its simplest form: a pool-wide index, `cumulative_funding`, advances by `funding_rate_per_second` every second, in whichever direction the open interest leans. Longs pay while long open interest is at least the short open interest, and shorts pay otherwise. Each position remembers the index at its entry (`entry_funding`), and settlement charges size × the index movement since entry, at `FUNDING_PRECISION` fixed point. For example, at the highest rate a pool may have, 277 per second, a 5,000 USDC position held for 2,000 seconds owes 2.77 USDC.

The program makes two simplifications:

- **The pool is the other side of every funding payment.** The heavier side pays the pool, and the pool pays the lighter side at the same rate out of `liquidity`, rather than the two sides paying each other.
- **The rate is flat**, rather than scaling with how lopsided the book is.

Production venues scale the rate with the imbalance and pass each payment from one side straight to the other. They keep this program's bookkeeping: a pool-wide index, and the index value each position recorded when it opened. The test `test_funding_charged_to_long` opens a lone long, lets two thousand seconds pass, and asserts that the long paid size × rate × seconds ÷ `FUNDING_PRECISION` in funding, all of which went to `liquidity`. To keep the other numbers in this chapter simple, the walkthrough pool sets the funding rate to zero, as the test suite's default market does.

The rate is quoted per second of wall-clock time, and the index stores the Clock's timestamp at its last advance, whatever the network's slot length, as the *Time* chapter explains. `initialize_pool()` refuses a rate above `MAX_FUNDING_RATE_PER_SECOND`, 277, just under 0.1% of a position's size per hour. If Maria could change the rate after creation, she could open a small position on the lighter side from any wallet, raise the rate, and close the position a few seconds later. The pool would pay her that funding out of the liquidity Carol and the other providers deposited. `test_operator_on_the_lighter_side_earns_only_the_fixed_rate` checks that a wallet on the lighter side earns exactly that rate and no more.

![](figures/perps-funding-index.svg)

## NVDAx Rallies: The Short Loses Value, and a Liquidator Is Paid to End It

The quarter goes Alice's way: NVDAx climbs to $110. Mark both positions to market with the program's PnL formula: size × price change ÷ entry price. Alice is up 500. Bob is down 500. Bob's **equity** is working collateral plus PnL minus funding owed: 995 − 500 = 495 USDC. His maintenance margin is 250, so he is safe. `liquidate_position()` refuses a healthy position with `PositionHealthy`, which `test_healthy_position_cannot_be_liquidated` checks.

At $115, Bob's equity is 995 − 750 = 245, under the 250 maintenance margin. He should close, but that means admitting he was wrong, and he keeps delaying. Dave runs a bot that calls `liquidate_position()` on any position whose equity has fallen to or below the maintenance margin, for the liquidation fee. The handler checks the position's health, not who is calling. `liquidate_position()` splits Bob's equity in this order:

- Bob's remaining equity, floored at zero: 245 USDC.
- Dave takes the liquidation fee, 1% of the 5,000 notional = 50 USDC, capped at remaining equity: 50.
- Bob is refunded the rest: 195 USDC, plus the rent from his position account, which closes.
- The LPs keep the difference between Bob's collateral and what was paid out: 995 − 245 = 750 USDC to `liquidity`.

A program runs only when someone sends it a transaction, so `liquidate_position()` pays whoever sends it a fee from the position's equity. Unlike the lending market's liquidator, Dave puts up no capital: he is paid for sending the transaction.

![](figures/perps-liquidation.svg)

If the price had jumped far enough to take Bob's equity below zero before anyone acted, there would be no equity to pay Dave from. The program follows Percolator here: the part of the fee the equity cannot cover is forgiven, and neither the insurance fund nor the LPs pay it. Anyone may still liquidate the position, and the LPs have a reason to. The loss beyond Bob's collateral is called the **deficit**. It is paid from `insurance_fund` first, and from the LPs' `liquidity` only after the fund is empty. Every further price move against the position adds to the deficit. `test_liquidation_of_bankrupt_position_charges_insurance_before_liquidity` liquidates such a position: the liquidator receives nothing, the position closes, the insurance fund pays 25 of a 40 USDC deficit, and the LPs bear the other 15.

> **Where a loss too big to pay goes.** A leveraged position can lose more than its collateral, and somebody still has to pay the winner on the other side. Venues handle this with a waterfall, which decides in advance who pays, in this order:
>
> - **Liquidation** takes it from the loser, while collateral remains. That is the job `liquidate_position()` does here.
> - **An insurance fund** takes it from tokens the venue set aside out of fees.
> - **The LPs** take what the fund cannot.
> - **A haircut** takes it from the winners.
>
> Some venues add **auto-deleveraging**, closing the most profitable positions on the winning side early; this program does not.

## Profit Is Paid Only as Far as the Pool Can Pay It

A trader's collateral is **senior**: the trader always gets it back, minus losses and fees. Their profit is **junior**: the pool pays it only as far as it holds the tokens to pay it. This is the risk model of Percolator, which the *Operating Financial Software* chapter names. When `close_position()` settles a winning position, it first computes the **haircut ratio**, `h`:

- The backing is `liquidity + insurance_fund`.
- The liability is the traders' unrealized profit across the pool, from the same per-side accumulators that price LP shares, at the current price. If the closing position's own profit is larger, the liability is that profit instead.
- `h` is the backing divided by the liability, capped at 1, in fixed point at `HAIRCUT_PRECISION`.

The winner is paid their profit × `h`, rounded down. While the pool can pay everyone, `h` is 1 and every profit is paid in full. `test_profit_runs_uncapped_when_backed` checks a profit with no cap on it. When a sharp move leaves traders owed more than the pool holds, every winner who closes is paid the same fraction. `test_haircut_scales_profit_when_pool_stressed` opens two longs owed 1,800 USDC between them against 900 of liquidity, and each is paid exactly half. The withheld part stays in the pool, and `h` rises again as losing positions settle their losses into it. A loss is never haircut.

The handler computes `h` before it removes the closing position from the accumulators. The closer is then counted among the winners being paid, and does not leave the others to absorb the shortfall. The profit paid can never exceed `liquidity + insurance_fund`, so a winning close is never refused for lack of backing. That holds even when losing positions still open on the other side make the pool's net liability smaller than the closer's profit. `test_winner_offset_by_open_loser_is_paid_not_refused` checks that case. The profit is paid from `liquidity` first and from `insurance_fund` for any remainder (`test_insurance_pays_profit_beyond_liquidity`).

A trader can take a profit only once the position has been open for `profit_warmup_slots`, counted from `entry_slot`. Before then the close fails with `ProfitNotMatured` (checked by `test_profit_blocked_before_maturation` and `test_profit_realized_after_maturation`). Someone who pushes the oracle to a false price cannot open a position and take its profit within those slots. By the time they can, the price has had that long to correct. A losing position can close in the slot it opened (`test_loss_not_gated_by_maturation`), and liquidation is never delayed.

## Closing at $120, With the Pool Paying in Full

At $120 Alice takes her win. Her position has been open far longer than ten slots. `close_position()` marks it one last time: profit 5,000 × 20 ÷ 100 = 1,000 USDC. Bob's position has been liquidated, so hers is the only one open, and the pool's 12,755 USDC of backing covers her 1,000 profit, so `h` is 1. The close fee is 10 basis points of size, 5. Her payout is 995 + 1,000 − 5 = **1,990 USDC**. That nearly doubles her stake on a 20% move, which is what 5x leverage means. The LPs' `liquidity` drops by her 1,000 profit, the fee splits between `program_fees` and `insurance_fund`, her position account closes, and the vault pays her out under the pool's signature. A close whose equity cannot cover its own fee fails with `PositionNotHealthy`.

![](figures/perps-close-position.svg)

Here is where everyone ends up:

- **Alice** turned 1,000 into 1,990 by being right with leverage.
- **Bob** turned 1,000 into 195 by being wrong and slow.
- **Dave** collected 50 USDC for one well-timed transaction.
- **Maria**'s `program_fees` holds 7.50, half of the 15 USDC charged on two opens and one close (Bob's liquidation charges no close fee). The other 7.50 is in `insurance_fund`, where it stays. She sweeps `program_fees` with `collect_fees()`, which pays her its balance and sets it to zero. It is the only handler that needs her signature once the pool exists, and it refuses anyone else (`test_collect_fees_requires_authority`).
- **Carol** owns a twelfth of the pool, which kept Bob's 750 loss and paid Alice's 1,000 profit. The pool is down 250 on the trading, and about 21 USDC of that is hers.

![](figures/perps-collect-fees.svg)

## The Math: Fees, PnL, Funding and Pool Shares Round Against the User

Every calculation is checked integer arithmetic. The program widens u64 amounts to u128 for products, uses i128 where a sign is needed (PnL, funding, equity), and multiplies before it divides. `basis_points_of()` rounds fees and the maintenance requirement up, against the trader. Only the insurance fund's cut of a collected fee rounds down (`basis_points_of_rounded_down()`). PnL floors, so a loss that is not a whole minor unit rounds up and a profit rounds down (`test_position_pnl_rounds_against_the_trader`). Funding rounds toward the pool: what a trader owes rounds up and what a trader receives rounds down (`test_position_funding_rounds_against_the_trader`). `add_liquidity()` values the pool rounding up and `remove_liquidity()` rounding down, and both then floor, so neither mints nor pays more than exact arithmetic would (`test_add_liquidity_values_the_pool_rounding_up`, `test_remove_liquidity_values_the_pool_rounding_down`). The haircut counts what traders are owed rounded up, then rounds the ratio and the payout down. Prices arrive at the oracle's fixed-point scale (10^8 here) and cancel out of the PnL formula, so positions settle in collateral minor units.

## The Invariants: Percolator's Guarantees, Simplified

This program is a simplified model of three of Percolator's four guarantees, under Percolator's own names:

- **No value creation**: no settlement pays out value the pool does not hold. Here that is the haircut, the profit warm-up, and the cap on `remove_liquidity()` at `liquidity`.
- **Account-local safety**: the entry-snapshot fields on `Position`.
- **Bounded progress**: the per-side accumulators and one-at-a-time liquidation.

The book's standing invariants hold here too. The vault balance is never less than `liquidity + total_collateral + program_fees + insurance_fund`, and equals it until someone donates to the vault; the tests' `assert_vault_matches_ledger` checks the equality. Every position opened at or above the initial margin can be closed by `close_position()` once the oracle price is inside the band, after the warm-up if it is in profit. It can be liquidated at any price once its equity is at or below the maintenance margin.

## The Failure Modes: Leverage Amplifies Whatever You Got Wrong

- **A stale or manipulated price**: with 10x leverage, a 1% price error is a 10% equity error in every open position at once. The seven price feed checks refuse a stale, malformed or uncertain price, and the band around the pool's average refuses a sudden jump. The pool creator chooses the price feed, and whoever controls it sets the prices the pool settles at. The band limits those prices for opens, closes and liquidity moves, and does not limit them for liquidations.
- **A position gapped through zero**: the insurance fund pays the deficit before the LPs do (checked by `test_liquidation_of_bankrupt_position_charges_insurance_before_liquidity`).
- **First-depositor share inflation**: `liquidity` grows with every funding payment and trader loss, and a liquidity provider can also be the pool's only trader. An attacker holding a single share can pay funding into the pool from their own position to make that share expensive, then wait for a deposit to round down. The withheld `MINIMUM_LIQUIDITY` makes this a loss for the attacker: their share is 1 of 1,001, and almost everything they pay in stays with the withheld shares. In the test the attacker holds a long for ten simulated years at the highest funding rate a pool may have, raising `liquidity` to about 88,000 minor units. The victim deposits just under twice that, which mints the victim 2,001 shares against the attacker's 1. Dividing by the bare supply of 1 would have minted the victim a single share. `test_inflating_liquidity_through_own_trades_does_not_pay` runs the attack: the attacker pays about 87,000 minor units of funding and gets back 88. Divided by the bare supply instead, the same attack returns them about 132,500, about 44,000 of it from the victim's deposit. `test_first_deposit_below_minimum_fails` checks that a first deposit of 999 minor units, one under `MINIMUM_LIQUIDITY`, fails with `DepositTooSmall`, and that 1,001 mints a single share.
- **Winning more than the pool holds**: the haircut (checked by `test_haircut_scales_profit_when_pool_stressed`).
- **Profit from a brief oracle spike**: refused until the position has been open for the warm-up (`ProfitNotMatured`).
- **Sandwiching and price drift**: every trader and LP handler takes a user-supplied bound and fails with `SlippageExceeded` instead of filling at an unexpected price.
- **Double close, double liquidation**: the position account closes when the position is closed or liquidated; the second call finds no account.
- **Dangerous configurations**: parameter validation at pool creation, including the two cross-checks: the initial margin above the maintenance margin, and the maintenance margin above the close fee.

## Testing Considerations

The suite's fifty-four tests share a mock oracle the tests set prices on, and a `Market` helper that builds the pool, warps slots, and re-derives position PDAs. Write one test per invariant and name it as the sentence it checks: `test_haircut_scales_profit_when_pool_stressed`, `test_remove_liquidity_capped_at_liquidity`, `test_healthy_position_cannot_be_liquidated`, `test_stale_price_rejected`, `test_collect_fees_requires_authority`.

The band tests set a price, move the clock, and assert the average to the minor unit: `test_single_update_moves_average_by_elapsed_fraction` checks that one read moves nothing and the next moves the average by exactly the elapsed share of the window.

`test_close_long_in_profit` checks the 1,990 payout this chapter computed, and `test_close_long_in_loss` and `test_close_short_in_profit` do the same for a loss and for a short. `test_liquidation_of_underwater_long` checks that a liquidator is paid and the position closes, and `test_liquidation_of_bankrupt_position_charges_insurance_before_liquidity` checks the exact split. When a future change breaks an invariant, the failing test's name says which one.

## What You Learnt from Building the Perpetual Futures Venue

A traditional futures exchange is a matching engine plus a clearing house with a margin department and a default-management process. The pool is the clearing house and the counterparty, the two margins are its margin department, the insurance fund and the haircut are its default fund, and a liquidator's bot closes out a defaulted position, paid per liquidation. Funding has no traditional counterpart: it does the job that expiry does for a dated future.

This chapter added seven concepts:

- **Profit is a junior claim.** Pay profit through the haircut ratio, so the pool never pays out more than it holds. Delay profit by a warm-up so nobody can take a profit from a brief false price.
- **An insurance fund before the LPs.** Route part of every open and close fee into a fund that pays a bankrupt position's deficit first, and forgive a liquidation fee the position's equity cannot cover.
- **Constant-time accounting.** Per-side scaled accumulators and per-position entry snapshots: Percolator's account-local-safety and bounded-progress guarantees, in miniature.
- **Two margins.** Require an initial margin to open a position and a lower maintenance margin to keep it, so a new position has room to move before it can be liquidated.
- **A price band around the program's own average.** Keep a time-weighted average of the oracle's price, credit each interval to the price seen at its start, and refuse trades at prices too far from the average, while letting liquidations through.
- **Funding.** A pool-wide index plus a per-position entry snapshot charges the heavier side a fee without visiting every position.
- **Mark-to-market share pricing.** LP shares price against AUM including traders' unrealized PnL, so neither a depositor nor a withdrawer can avoid an open position's result.

In the *Where to Go From Here* chapter we will cover what this book left out, and how to take a program of your own from an idea to mainnet. The companion repository holds the code.

[^perps-volume]: [defillama.com](https://defillama.com) tracks spot and perpetual volumes side by side, so the two can be compared on one page. It moves with the market.
