# Chapter 15: The Constant-Product AMM

The *Order Book Exchange* chapter built an exchange where every price is a commitment someone posted. This chapter builds the other kind: an **automated market maker**, where nobody posts prices. Every incoming order fills at once, at a price a formula sets. The tokens come from **liquidity providers**, who earn a fee on every trade. That fee pays them for impermanent loss, the amount by which providing liquidity falls behind holding the same tokens when the price moves. This chapter calculates it.

AMMs work where order books do not: tokens without much trading volume, where a taker might wait forever for a matching maker. So they are the standard venue for new token launches, and this chapter follows one. Orca and Raydium are popular AMMs on Solana. The program lives at `finance/token-swap` in the companion repository.

## X Times Y Equals K, and K Prices Every Trade

The pool holds two tokens. The first is ACME, the newly listed stock of a robotics startup. Call the amount of it **X**. The second is USDC, because you quote in the stable asset. Call the amount of it **Y**. **K is X times Y.** During a trade the program holds K fixed. A buyer who adds USDC gets the amount of ACME that keeps X times Y at K, rounded down. Rearranged, that gives the pricing formula:

output = taxed_input × other_reserve ÷ (this_reserve + taxed_input)

where taxed_input is the trader's input minus the trading fee, and the reserves are the pool's balances of the input and output tokens.

The spot price is the ratio Y ÷ X, and every trade moves it. Buying ACME removes X and adds Y, so the next buyer pays more. A trade that is big relative to the pool moves the price a lot. That is price impact, and a deeper pool has less of it.

**The curve holds K fixed while it prices a trade, and K changes between trades.** It grows two ways:

- **Liquidity deposits** add more of both tokens at the same ratio.
- **Fees**: the liquidity providers' share of every trade's fee joins the reserves, but the curve does not use it to price the trade. Nobody is paid it at the time. Liquidity providers collect it as part of their slice when they withdraw.

Liquidity withdrawals shrink K, by the withdrawer's share of both reserves.

![](figures/amm-curve.svg)

## Creating the Venue Sets the Launch Price

Maria operates the AMM and is launching ACME today. She earns two ways: an admin share of every trading fee, and LP fees on the liquidity she provides herself. Like every character in this book, she starts with one SOL and 1,000 USDC. She also holds 400 ACME of founder stock.

Maria runs `initialize_config()` with a fee of 30 basis points and an admin share of 1,667 basis points, about one sixth of each fee. Then she runs `initialize_pool()` for ACME/USDC, which creates the pool config, the LP mint, and the two vaults, and takes the pool's first deposit in the same instruction. She believes a fair launch price is $2.25, so she passes 400 ACME and 900 USDC, the founder stock and nine-tenths of her cash.

Those two transactions created the venue's five accounts.

The **config** is a singleton account at a PDA (seed `"config"`). It holds the `admin`, the trading `fee` in basis points, and the `admin_share_bps`, the slice of each fee that belongs to the admin rather than the LPs. Having one config per deployed program keeps the example simple.

The **pool config** is an account at a PDA seeded by the config and the two mints, so there is one per trading pair. The program enforces one rule at creation: `mint_a` must sort below `mint_b`, or creation fails with `InvalidMintOrder`. Without that fixed order, an (ACME, USDC) pool and a (USDC, ACME) pool would both exist and split the liquidity between them.

Two vaults, `pool_a` and `pool_b`, hold the tokens, and their authority is the pool config PDA. The **LP mint** (`liquidity_provider_mint`) has the same PDA as its mint authority, and its tokens are the receipts liquidity providers hold. Only the program can sign as that PDA, with the pool config's seeds, so nobody else can move the vaults' tokens or mint LP tokens.

The pool config has two more fields, `admin_fees_owed_a` and `admin_fees_owed_b`. A swap never transfers the admin's share of fees. The share accrues in these counters as a *virtual claim* while the tokens stay in the vaults. So every piece of LP-facing math runs on **effective reserves**: the raw vault balance minus the admin's owed slice. The admin's fees do not raise LP yield and do not move the price. The order book kept its fees in a separate fee vault. This pool leaves them in the trading vaults and records the admin's share in these two counters.

**The first deposit sets the price**, so `initialize_pool()` takes it in the instruction that creates the pool. If a pool existed empty first, whoever deposited first would set the price in place of its creator. A deposit of zero on either side fails with `EmptyInitialDeposit`, so no pool exists with an empty vault. Now X = 400, Y = 900, and K = 360,000.

Her LP tokens come from the formula the *Arithmetic of Money* chapter described: the **integer square root of X times Y**. `initial_lp_amount()` computes it, floored, with `integer_sqrt()`, the program's own Newton's method loop on u128. The square root of 360,000 is exactly 600, so her LP position is 600 minus `MINIMUM_LIQUIDITY`. That is a floor of 100 minor units of LP supply that is **never minted to anyone**. The LP mint has six decimals, so the floor is a ten-thousandth of one LP token. It never exists as supply, while the reserves it represents stay in the pool. Many AMMs mint the floor instead, to an address nobody can sign for, so that the LP mint's supply counter is the true total. Either way nobody can ever withdraw the reserves behind the floor. This program keeps the floor in its own arithmetic rather than in the mint. Its value is a fraction of a cent. The floor defends against the inflation attack: a donation cannot round a later deposit to zero without giving most of itself to units nobody can redeem. The failure modes below run the numbers. `deposit_and_mint_lp_tokens()` makes the transfers into the vaults and the mint to Maria, and every later deposit ends with the same code. Only the arithmetic that chose the amounts is different for the first deposit.

![](figures/amm-first-deposit.svg)

## Adding Liquidity in Ratio Does Not Move the Price

Alice works at ACME and holds a grant of 100 ACME alongside her standard wallet. She becomes the second liquidity provider, because she wants to earn fees on her ACME grant. Liquidity providers cannot change the pool's ratio, so her 100 ACME must arrive with a matching 225 USDC (100 × $2.25). The handler enforces this by clamping. It computes how much of token B her token A implies at the current effective reserves, and uses whichever pairing fits inside what she offered. It rejects with `DepositAmountTooSmall` if the clamp rounds her deposit to zero. The handler mints her LP tokens in proportion to her deposit: the smaller of her share against each side, floored. It checks that amount against her `minimum_lp_tokens_out`. It mints her share against the LP supply plus `MINIMUM_LIQUIDITY`, which the withdrawal below explains.

X is now 500, Y is 1,125, K is 562,500. The price is still $2.25. **Deposits grow K without touching the price.**

![](figures/amm-alice-deposit.svg)

## A Buy Moves the Price Along the Curve

Bob is early and bullish. He runs `swap_tokens()` to spend 100 USDC, a tenth of everything he has, on ACME. He passes a `min_output_amount` as his slippage check. Three things happen in this order.

**The fee is deducted first.** 30 basis points of 100 is 30 cents. The admin share is 1,667 basis points of that, rounded up in minor units: about 5 cents. It accrues to `admin_fees_owed_b` as Maria's virtual claim. The remaining 25 cents stays in the pool, where it adds to the reserves that back every LP token. Bob's taxed input is 99.70.

**The curve prices the trade.** It prices against Y plus the taxed input, 1,224.70, so X must fall to K ÷ 1,224.70 ≈ 459.3. The vault itself receives all 100 USDC. Bob receives about 40.7 ACME. He paid an *average* of about $2.46 per token. The quoted price before his trade was $2.25, and the spot price after it is about $2.67, because his own trade moved the price along the curve as it executed.

**The invariant is re-checked.** After the transfers land, the handler reads both vault balances again and requires the new effective product to be at least the old one. Otherwise it fails with `InvariantViolated`. The program's own comment calls this the most important defensive check in the file. If a bug above it overpays a trader by more than the LP fee is worth, the effective product ends below the old one, and the swap fails. This follows the *Arithmetic of Money* chapter's rule: assert after the math. The check allows K to grow, because the LP fee and rounding dust both add to the reserves.

The curve priced the trade with K held fixed. It did not price against the 25 cents of LP fees. Those raised K once the input landed, so K after Bob's trade is about 562,615.

![](figures/amm-bob-swap.svg)

## The Next Trader Pays the Price the Last One Made

Carol has watched the launch all morning and buys $50 of ACME even though the price has already moved. Her $50 splits into 15 cents of fees (about 2.5 cents for the admin, about 12.5 cents for the LPs) and 49.85 of taxed input. The same arithmetic gives her about 18 ACME at an average near $2.78.

![](figures/amm-carol-buy.svg)

## Selling Back Pays the Fee in the Input Token

Bob sells 20 of his 40.7 ACME. A sell is the same instruction with `input_is_token_a` flipped. Now the fee is deducted from his ACME input: 0.06 ACME, of which 0.01 accrues to `admin_fees_owed_a`. The curve prices against X plus the taxed 19.94 ACME, the vault receives all 20, and Y falls to keep the product. Bob receives about 55.11 USDC, an average near $2.76 against the $2.46 he paid. The spot price falls back to about $2.64. The two owed counters now hold claims in *both* tokens, so the claim instruction pays out both.

![](figures/amm-bob-sell.svg)

## The Admin Sweeps Its Share of the Fees

Maria runs `claim_admin_fees()` whenever she likes. It zeroes both owed counters and transfers those amounts from the vaults to her token accounts, signed by the pool config. Anyone else is rejected (`test_claim_admin_fees_rejects_non_admin`), and claiming when nothing is owed fails with `NothingToClaim`. It makes one transfer per token, however many swaps accrued it. The order book's `settle_funds()` pays out a user's unsettled balances the same way, however many fills accrued them.

![](figures/amm-maria-claims.svg)

## Withdrawing Realizes Impermanent Loss

Alice wants her capital back. `withdraw_liquidity()` pays her a proportional slice of both effective reserves and burns her LP tokens. It divides by the LP supply *plus* `MINIMUM_LIQUIDITY`, the same divisor her deposit was minted against. Reserves back the locked floor, but the supply counter does not include it. Leaving it out here would overpay every withdrawer, and leaving it out of the deposit would underpay every depositor.

Alice does not get back what she deposited. She deposited 100 ACME and 225 USDC. The pool's mix has shifted since, so her slice is about 92.3 ACME and 244 USDC. At the current price, that is worth roughly $1.50 *less* than her original tokens would be if she had kept them in her wallet.

![](figures/amm-alice-withdraw.svg)

That gap is **impermanent loss**, and every LP is exposed to it. A constant-product pool automatically sells the token that is rising and collects the token that is falling. So an LP does worse than just holding whenever the price moves, and worse still the further it moves. **An LP position profits from trading volume, not from price direction.** If the fees collected exceed the gap, LPing wins. If the price moves far in one direction on low volume, holding wins. It is called "impermanent" because it becomes final only at withdrawal. If Alice had stayed in and ACME had returned to $2.25, there would have been no loss.

![](figures/amm-impermanent-loss.svg)

Fee income pays an LP for carrying that gap, and the gap is small for ordinary moves. It grows with the square of the price change, so a move of a quarter costs Alice $3 or $4 depending on the direction, and a doubling about $39. The LPs keep 25 of every 30 basis points of fee and Alice holds a fifth of the pool, so she earns about five basis points of everything traded: $10 for every $20,000. The table compares the two for her $450 position, counting fee income at face value. The "Just holding" column is what she would have had by holding. Each LP column is what she has at withdrawal minus that amount. The fee columns are $20,000, $100,000, and $400,000 of trading. The last is roughly a year of trading half the pool's value every day.

| ACME at withdrawal | Just holding | LP, no fees | LP, $10 of fees | LP, $50 of fees | LP, $200 of fees |
|---|---|---|---|---|---|
| $1.13 (halves) | $338 | −$19 | −$9 | +$31 | +$181 |
| $1.69 (down a quarter) | $394 | −$4 | +$6 | +$46 | +$196 |
| $2.25 (unchanged) | $450 | $0 | +$10 | +$50 | +$200 |
| $2.81 (up a quarter) | $506 | −$3 | +$7 | +$47 | +$197 |
| $4.50 (doubles) | $675 | −$39 | −$29 | +$11 | +$161 |
| $9.00 (quadruples) | $1,125 | −$225 | −$215 | −$175 | −$25 |

In any row, LPing wins once fee income exceeds the gap. For ordinary moves that takes little: $10 of fees covers a move of a quarter in either direction. The "LP, no fees" column is the solid curve in the figure. There the LP is behind in every row but one, because with no fee income, nothing pays LPs for that risk. In the last column the LP is still behind when the price quadruples. A fourfold move opens a $225 gap, wider than a year of $200 in fees can cover.

## The Math: Floors Everywhere, and a Square Root by Newton

Every division between the pool and a trader or LP rounds **in the pool's favor**. Swap output, LP minting and withdrawal amounts floor. The fee rounds up, so a trader never pays a minor unit less than the rate (`test_swap_fee_rounds_up`). The admin's share of the fee also rounds up, against the LPs. The dust stays in the reserves and accrues to all LPs, which is the direction the *Arithmetic of Money* chapter sets. Every multiplication runs in u128 before its division (multiply before divide). Every step that can overflow is `checked_*` with `MathOverflow` on failure. The only unusual operation is the first deposit's square root in `initialize_pool()`. It is a short loop of Newton's method on integers, floored like every other amount of LP tokens the pool mints.

`swap_tokens()` takes an exact input and a minimum output, so each trade can be written only one way. Many AMMs also accept the reverse, an exact output and a maximum input, and then one trade, such as 100 USDC for about 40.7 ACME, can be sent either way. Both handlers must charge the same fee and round in the pool's favor by the same rule, or traders send every trade through whichever costs less. If your AMM has both, test it by pricing one trade both ways and asserting that the trader pays the same input for the same output.

## The Invariants: K Must Not Decrease

- After every swap, effective X times effective Y is at least what it was before. The program checks this onchain after the transfers and does not assume it from the algebra.
- LP-facing math uses effective reserves, so it never includes the admin's owed fees.
- LP tokens are a fixed-share claim: minted in proportion to the deposit and burned in proportion to the withdrawal.
- Both effective reserves are positive from creation on: `initialize_pool()` funds them, a withdrawal leaves the floor's share behind, and a swap's output is less than the reserve it comes from.

## The Failure Modes: Empty Pools, First Deposits, and the Vacuous Invariant

- **The empty-reserve drain.** If one reserve were zero, the swap formula would output the *entire* other reserve (output = input × other ÷ (0 + input) = other). The invariant check would not catch it either, because the pre-trade K would be 0 × other = 0, and "new K ≥ 0" is always true. The swap and the deposit each require both effective reserves to be positive (`EmptyPoolReserve`) before any pricing runs. Without the check, the deposit would take the depositor's ratio as the price of a pool that has none. No instruction reaches that state, so `test_pool_creation_cannot_be_front_run` puts a pool there by hand, zeroing a vault's balance, and checks that a deposit is refused.
- **The inflation attack.** The `MINIMUM_LIQUIDITY` floor makes the inflation attack from the *Adversary* chapter unprofitable. The smallest pool an attacker can open leaves them 1 minor unit of LP out of 101 units of supply. Rounding a deposit down to zero then takes a donation of about 101 times that deposit, and 100/101 of the donation belongs to units nobody can redeem. The floor has to be in both divisors. If a deposit were divided by the bare supply of 1, a donation only as large as the deposit would make it round down. `test_donation_cannot_round_a_later_deposit_to_zero` runs the attack with a donation of 1,000,000 minor units to each vault: the victim's equal deposit is minted 100 minor units of LP, and the attacker's single unit redeems 9,950 minor units of token A.
- **The first deposit sets the price, so the creator makes it.** Every later deposit is clamped to the creator's price. `test_pool_creation_cannot_be_front_run` opens Maria's pool and has a second wallet deposit 400 ACME against 100 USDC in the next transaction: the USDC binds, 44.44 of the ACME is taken, and the pool still prices at $2.25 to the cent.
- **Slippage and sandwiches.** Every trade and deposit carries a minimum the caller supplies (`min_output_amount`, `minimum_lp_tokens_out`, the withdrawal minimums), and the tests check that each one rejects (`SlippageExceeded`, `DepositBelowMinimum`, `WithdrawalBelowMinimum`). The program cannot choose the number for you. A zero minimum is legal, and a sandwich attacker hopes you send one.
- **Someone else creates the one pool first.** One pool per pair (`InvalidMintOrder`, above) means anyone can create it. That includes someone who bought a new token on a launchpad and opens its pool before the launchpad moves the token to the AMM. Here the creator chooses nothing that lasts. The fee and the admin come from the config. The first price is the one thing the creator does set, and arbitrage corrects it. A launchpad whose graduation calls `initialize_pool()` fails instead, because the pool config account already exists. So a program that moves tokens into a pool has to check whether the pool exists, and deposit into it when it does.

## Testing Considerations

The suite (`tests/test_swap.rs`) covers the creation, deposit, swap, withdrawal, and fee sections of this chapter: every test opens its pool through `initialize_pool()`, and `test_pool_creation_cannot_be_front_run` runs the hostile deposit against Maria's. Two tests, `test_invariant_holds_after_normal_swap` and `test_invariant_holds_after_b_to_a_swap`, check K's direction both ways. Two others, `test_lp_mint_after_swap_uses_effective_reserves` and `test_deposit_after_swap_uses_shifted_effective_ratio`, check the admin-fee exclusion, the accounting a refactor is most likely to break. Two more, `test_deposit_clamps_excess_amount_a` and `_b`, check the ratio clamp from both directions. Test both directions of every symmetric flow. The three reverts-below-minimum tests check every slippage minimum. If you write one invariant test for your own AMM, make it the round trip: swap in, swap back, and assert the pool did not lose value.

## What You Learnt from Building the Constant-Product AMM

The order book needed two trees, a matching engine, and maker accounts, because humans were quoting the prices. The AMM replaced all of it, and the market makers themselves, with a pricing formula. A pool fills any trade at once, at a price set by a curve. Anyone willing to supply the pool funds it and earns fees.

Seven concepts came with the curve:

- **A formula as the market maker.** Output = taxed input × other reserve ÷ (this reserve + taxed input). The first deposit sets the price, and every trade pays its own price impact.
- **How K changes.** Deposits raise it without moving the price, and withdrawals lower it. During a swap the program holds it fixed while the curve prices the trade, and the LP fee raises it once the input lands.
- **A product check needs both factors positive.** If either is zero, the product is zero and any trade passes the check.
- **Assert after the math.** The post-trade K check reads both vaults again after the transfers. This applies the *Arithmetic of Money* chapter's rule to a swap.
- **Effective reserves.** Every piece of LP-facing math uses the raw vault balance minus the admin's owed slice.
- **The inflation-attack defense.** A locked minimum of LP supply, never minted to anyone, keeps the share divisor from ever being only a few minor units.
- **Impermanent loss.** The further the price moves in either direction, the more the LP loses against holding the two tokens, and only fees make up for it.

In the *Prop AMM* chapter we will build a market maker that quotes its own capital at prices taken from an oracle. There is no curve, so a trade does not move the price and there is no impermanent loss. The firm carries a different risk: the traders who arrive while its quote is stale know something it does not. The *Managed Fund* chapter, later in the book, uses venues like these to trade investors' deposits. The question there is what the manager is allowed to do with them.
