// The Market Makers talk: six designs for taking the other side of a trade,
// in the order they appeared, and how each pays its liquidity providers.
//
// Unlike the chapter talks it has no account diagrams, so its scene has no
// steps. It reuses the chapters' own examples where one exists: Chapter 14's
// NVDAx order book, Chapter 15's ACME pool (500 ACME and 1,125 USDC, and Bob's
// 100 USDC buy), and Chapter 16's NVDAx prop AMM. The designs the book does not
// build (StableSwap, concentrated liquidity, price bins) are shown with the
// same ACME pool, so every number on those slides is computed below from the
// design's own formula, and Bob's trade can be compared across them.

(function () {
  // ---- Chapter 15's pool, and Bob's buy into it.
  const ACME = 500, USDC = 1125, PRICE = 2.25, K = ACME * USDC; // K = 562,500
  const BOB_IN = 100 * (1 - 0.003); // 99.7 USDC reaches the curve after the 0.3% fee
  const cpAfter = K / (USDC + BOB_IN); // ≈ 459.3 ACME left
  const cpOut = ACME - cpAfter; // ≈ 40.7 ACME to Bob
  const cpPrice = (USDC + 100) / cpAfter; // ≈ $2.67

  // ---- Concentrated liquidity: the same deposit in one range, $1.50 to
  // $3.375 (the price divided and multiplied by 1.5). In a range, depth L
  // satisfies USDC = L(√P − √Pa) and ACME = L(1/√P − 1/√Pb).
  const LO = PRICE / 1.5, HI = PRICE * 1.5;
  const L_CP = Math.sqrt(K); // 750: a constant-product pool's depth at every price
  const L_CL = USDC / (Math.sqrt(PRICE) - Math.sqrt(LO)); // ≈ 4,087, and it holds 500 ACME
  const clRoot = Math.sqrt(PRICE) + BOB_IN / L_CL;
  const clOut = L_CL * (1 / Math.sqrt(PRICE) - 1 / clRoot); // ≈ 43.6 ACME
  const clPrice = clRoot * clRoot; // ≈ $2.32
  const clAt350 = L_CL * (Math.sqrt(HI) - Math.sqrt(LO)); // ≈ 2,503 USDC once ACME passes $3.375
  const cpAt350 = 2 * Math.sqrt(K * 3.5); // ≈ $2,806: the constant-product pool at $3.50
  const holdAt350 = ACME * 3.5 + USDC; // $2,875: the same tokens, held

  // ---- Price bins: the same deposit in 17 bins 5% apart. The 8 bins below
  // the price hold the USDC, the 8 above hold the ACME, and the active bin
  // holds half a share of each.
  const STEP = 1.05;
  const binPrice = (k) => PRICE * STEP ** k;
  const usdcPerBin = USDC / 8.5; // ≈ 132.35 USDC
  const acmePerBin = ACME / 8.5; // ≈ 58.82 ACME
  const activeAcme = acmePerBin / 2; // ≈ 29.41 ACME, costing ≈ 66.18 USDC
  const leftover = BOB_IN - activeAcme * PRICE; // ≈ 33.52 USDC spent in the next bin up
  const nextAcme = leftover / binPrice(1); // ≈ 14.19 ACME at $2.3625
  const binOut = activeAcme + nextAcme; // ≈ 43.6 ACME

  // ---- A prop AMM quoting ACME at 10 basis points over a $2.25 oracle price.
  const propOut = 100 / (PRICE * 1.001); // ≈ 44.4 ACME

  // ---- StableSwap, two tokens, amplification 10, a million of each.
  const A = 10;
  function stableD(x, y) {
    const S = x + y, Ann = A * 4;
    let D = S;
    for (let i = 0; i < 255; i++) {
      const Dp = (D * D * D) / (4 * x * y), prev = D;
      D = ((Ann * S + 2 * Dp) * D) / ((Ann - 1) * D + 3 * Dp);
      if (Math.abs(D - prev) < 1e-12) break;
    }
    return D;
  }
  function stableY(x, D) {
    const Ann = A * 4, c = (D * D * D) / (4 * x * Ann), b = x + D / Ann;
    let y = D;
    for (let i = 0; i < 255; i++) {
      const prev = y;
      y = (y * y + c) / (2 * y - (D - b));
      if (Math.abs(y - prev) < 1e-12) break;
    }
    return y;
  }
  const D1 = stableD(1, 1); // in millions
  const ssOut = (1 - stableY(1.01, D1)) * 1e6; // ≈ 9,995.24 USDT for 10,000 USDC
  const cpssOut = (1 - 1 / 1.01) * 1e6; // ≈ 9,900.99 USDT on X × Y = K

  // ---- Loss to arbitrage on X × Y = K: σ²/8 of the pool a day for daily moves
  // of σ (Milionis, Moallemi, Roughgarden and Zhang, 2022), against fee income
  // of 0.3% of the day's volume. Both as a percentage of the pool a year.
  const lvrYear = (sigma) => ((sigma * sigma) / 8) * 365 * 100; // 2%: 1.8; 5%: 11.4
  const feeYear = (volumePct) => volumePct * 0.003 * 365; // daily volume as % of the pool
  const breakEven = (sigma) => lvrYear(sigma) / (0.003 * 365); // 2%: 1.67%; 5%: 10.4%

  const f1 = (v) => v.toFixed(1);
  const f2 = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (v) => Math.round(v).toLocaleString("en-US");
  const range = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  const logRange = (a, b, n) => range(Math.log(a), Math.log(b), n).map(Math.exp);

  // A bin's bar spans halfway to its neighbours on the log axis.
  const binBar = (k, y0, y1, tone, extra = {}) => ({
    kind: "bar", x0: binPrice(k) / Math.sqrt(STEP), x1: binPrice(k) * Math.sqrt(STEP), y0, y1, tone, gap: 4, ...extra,
  });
  const bins = [];
  for (let k = -8; k <= 8; k++) {
    if (k < 0) bins.push(binBar(k, 0, usdcPerBin, "mint", { grow: true }));
    if (k > 1) bins.push(binBar(k, 0, acmePerBin * binPrice(k), "lavender", { grow: true }));
  }

  const priceTicks = [1, 1.5, 2.25, 3.375, 5].map((at) => ({ at, label: `$${at}` }));

  window.MM_DECK = {
    series: "Quicknode Solana Finance",
    assets: "../assets/",
    slides: [
      { type: "title", lines: ["How onchain", "[market makers]", "evolved"] },
      {
        type: "columns",
        columns: [
          {
            heading: "What you should {know}",
            sub: "Before you start",
            items: [
              "A trade needs a buyer and a seller",
              "An AMM prices trades with a formula instead of posted orders",
              "LPs, liquidity providers, deposit the tokens an AMM trades",
            ],
          },
          {
            heading: "What you'll {learn}",
            sub: "Six designs, from order books to prop AMMs",
            items: [
              "Where each design keeps its liquidity, and what that does to a trade",
              "What each design gains and costs, for traders and for LPs",
              "How LPs get paid, and why fees are their only income",
            ],
          },
        ],
      },
      {
        type: "split",
        heading: "Every trade needs someone on the [other side]",
        sub: "A market maker is whoever stands ready to be that someone",
        cards: [
          { icon: "tpl:propamm-maker", name: "Quotes both sides", text: "A price to sell at, the ask, and a lower one to buy at, the bid" },
          { icon: "tpl:propamm-inventory", name: "Holds both tokens", text: "So any trader can be filled the moment they arrive" },
          { icon: "tpl:propamm-spread", name: "Earns a spread or a fee", text: "Its pay for taking the other side of every trade" },
          { icon: "tpl:price-rises", name: "Loses to traders who know more", text: "When the market moves, the first trader at the old price wins, and the market maker pays" },
        ],
      },
      {
        type: "timeline",
        heading: "Each design answered a [cost] of the one before",
        events: [
          { date: "Before AMMs", name: "Order book", text: "Makers post prices and wait", tone: "white" },
          { date: "Nov 2018", name: "Constant product", text: "Uniswap v1: X × Y = K", tone: "mint" },
          { date: "Jan 2020", name: "StableSwap", text: "Curve: flat near 1:1", tone: "lavender" },
          { date: "Feb 2021", name: "Raydium", text: "Constant product on Solana", tone: "white" },
          { date: "May 2021", name: "Concentrated liquidity", text: "Uniswap v3: LPs pick a range", tone: "mint" },
          { date: "Jun 2021", name: "Saber", text: "StableSwap on Solana", tone: "lavender" },
          { date: "Jan 2022", name: "Lifinity", text: "A pool priced by an oracle", tone: "white" },
          { date: "Apr 2022", name: "Orca Whirlpools", text: "Concentrated liquidity on Solana", tone: "mint" },
          { date: "Feb 2023", name: "Phoenix", text: "An order book fully onchain", tone: "lavender" },
          { date: "Dec 2023", name: "Meteora DLMM", text: "Price bins, dynamic fees", tone: "white" },
          { date: "Oct 2024", name: "SolFi", text: "Prop AMMs take off", tone: "mint" },
        ],
      },

      // ---- Design 1: the order book, with Chapter 14's NVDAx market.
      {
        type: "statement",
        heading: "Design 1: the [order book]",
        sub: "The oldest design: makers post the prices. Phoenix runs one fully onchain, and Chapter 14 builds one",
      },
      {
        type: "plot",
        heading: "Every price on the book is an order someone [posted]",
        sub: "Chapter 14's NVDAx market: Alice asks 265 for ten shares, Bob bids 250 for four",
        x: [238, 272], y: [0, 12],
        xTicks: [240, 245, 250, 255, 260, 265, 270].map((at) => ({ at, label: `$${at}` })),
        yTicks: [0, 4, 8, 12].map((at) => ({ at, label: String(at) })),
        xLabel: "NVDAx price (USDC)", yLabel: "Shares on offer",
        legend: [{ tone: "mint", name: "Bids: buyers' USDC" }, { tone: "lavender", name: "Asks: sellers' NVDAx" }],
        layers: [
          { kind: "bar", x0: 249.2, x1: 250.8, y1: 4, tone: "mint", grow: true, until: 1, label: "Bob: 4 at 250" },
          { kind: "bar", x0: 264.2, x1: 265.8, y1: 10, tone: "lavender", grow: true, label: "Alice: 10 at 265" },
          { kind: "text", at: [257.5, 6.2], label: "Spread: 15", anchor: "middle", tone: "plain", until: 1 },
          // Carol asks 245 for three; it crosses Bob's bid and fills at his 250.
          { kind: "bar", x0: 249.2, x1: 250.8, y1: 1, tone: "mint", build: 1, label: "Bob: 1 left" },
          { kind: "bar", x0: 244.2, x1: 245.8, y1: 3, tone: "outline", build: 1, label: "Carol asks 245 × 3" },
          { kind: "text", at: [247.5, 8.4], label: "Fills at Bob's posted 250", anchor: "middle", tone: "green", build: 1 },
        ],
      },
      {
        type: "tradeoffs",
        heading: "The order book: makers in [control]",
        gains: [
          { name: "Makers choose every price", text: "A quote can sit one tick from the market, at the size the maker wants" },
          { name: "Tight spreads when makers compete", text: "Liquid pairs such as SOL against USDC trade a hair apart" },
          { name: "A resting order never fills worse", text: "It fills at the price its maker posted" },
        ],
        costs: [
          { name: "Needs professional makers", text: "Someone watches the market and re-posts every order as prices move" },
          { name: "Every re-price is a transaction", text: "Each cancel and each new order is an instruction someone pays for" },
          { name: "Empty on launch day", text: "A token launched today has no makers yet, so a buyer waits for a seller" },
        ],
      },

      // ---- Design 2: constant product, with Chapter 15's ACME pool.
      {
        type: "statement",
        heading: "Design 2: [X × Y = K]",
        sub: "Uniswap v1 in 2018 and v2 in 2020. Raydium brought constant-product pools to Solana in 2021, and Chapter 15 builds one",
      },
      {
        type: "plot",
        heading: "Every trade slides along the [curve]",
        sub: "Chapter 15's pool holds 500 ACME and 1,125 USDC, so K is 562,500 and the price is 1,125 ÷ 500 = $2.25",
        x: [300, 700], y: [700, 1700],
        xTicks: [300, 400, 500, 600, 700].map((at) => ({ at, label: String(at) })),
        yTicks: [800, 1000, 1200, 1400, 1600].map((at) => ({ at, label: money(at) })),
        xLabel: "ACME in the pool", yLabel: "USDC in the pool",
        layers: [
          { kind: "line", tone: "purple", points: range(335, 700, 60).map((x) => [x, K / x]), label: "X × Y = 562,500", labelAt: [600, 1010] },
          { kind: "dot", tone: "white", at: [ACME, USDC], label: "$2.25", dx: 16, dy: 22, until: 1 },
          { kind: "seg", build: 1, from: [ACME, USDC], to: [ACME, USDC + BOB_IN], label: `Bob adds ${f1(BOB_IN)} USDC`, labelAt: [508, 1185] },
          { kind: "seg", build: 1, from: [ACME, USDC + BOB_IN], to: [cpAfter, USDC + BOB_IN], label: `takes ${f1(cpOut)} ACME`, labelAt: [508, 1250] },
          { kind: "trade", build: 1, points: range(ACME, cpAfter, 24).map((x) => [x, K / x]) },
          { kind: "text", build: 1, at: [cpAfter - 12, USDC + BOB_IN - 34], label: `$${f2(cpPrice)}`, anchor: "end", tone: "green" },
          { kind: "text", build: 1, at: [560, 1560], label: `He paid $${f2(100 / cpOut)} an ACME on average: his own trade moved the price`, anchor: "middle", tone: "plain" },
        ],
      },
      {
        type: "plot",
        heading: "X × Y = K spreads its depth from [$0 to infinity]",
        sub: "Depth sets how far a trade moves the price: twice the depth, half the move. The pool keeps the same depth, 750, at every price",
        x: [0.5, 10], xLog: true, y: [0, 1200],
        xTicks: [0.5, 1, 2.25, 4.5, 9].map((at) => ({ at, label: `$${at}` })),
        yTicks: [{ at: 750, label: "750" }],
        xLabel: "ACME price (log scale)", yLabel: "Depth",
        legend: [{ tone: "mint", name: "Held as USDC" }, { tone: "lavender", name: "Held as ACME" }, { tone: "green", name: "Trades on a typical day" }],
        layers: [
          { kind: "bar", x0: 0.5, x1: PRICE, y1: L_CP, tone: "mint", grow: true, label: "to $0", labelTone: "plain" },
          { kind: "bar", x0: PRICE, x1: 10, y1: L_CP, tone: "lavender", grow: true, label: "to infinity", labelTone: "plain" },
          { kind: "vline", at: PRICE, label: "$2.25" },
          // From $2.00 to $2.50 the pool trades 1 − √(2.25/2.5) ≈ 5% of its ACME
          // and 1 − √(2/2.25) ≈ 6% of its USDC.
          { kind: "bar", build: 1, x0: 2, x1: 2.5, y1: L_CP, tone: "green" },
          { kind: "text", build: 1, at: [2.62, 1010], label: "$2.00 to $2.50 trades 5% of the ACME and 6% of the USDC", tone: "green" },
          // ACME left at price P is √(K ÷ P): 250, half of it, at $9.
          { kind: "text", build: 2, at: [5.3, 540], label: "Half the ACME sells only if", anchor: "middle", tone: "ink" },
          { kind: "text", build: 2, at: [5.3, 450], label: "the price quadruples, to $9", anchor: "middle", tone: "ink" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "X × Y = K: anyone can be the [market maker]",
        gains: [
          { name: "Anyone can be an LP", text: "One deposit of both tokens, and nothing to manage after it" },
          { name: "Always a price, at any size", text: "The pool never runs out: the price climbs instead" },
          { name: "Works on launch day", text: "Maria opened ACME's market with one pool and no makers" },
        ],
        costs: [
          { name: "Price impact", text: `Bob's 100 USDC moved ACME from $2.25 to $${f2(cpPrice)}` },
          { name: "Most of the deposit sits idle", text: "Half the ACME waits for a price four times today's" },
          { name: "Impermanent loss", text: "Any move from the deposit price leaves LPs behind holding" },
        ],
      },

      // ---- Design 3: StableSwap.
      {
        type: "statement",
        heading: "Design 3: [StableSwap] for pegged pairs",
        sub: "Curve in January 2020; Saber brought it to Solana in June 2021",
      },
      {
        type: "plot",
        heading: "StableSwap bends X × Y = K [flat] around 1:1",
        sub: "A pool of USDC and USDT, a million of each. StableSwap's amplification, 10 here, sets how flat the middle is: real pools often use more",
        x: [0, 2.05], y: [0, 2.05],
        xTicks: [0, 0.5, 1, 1.5, 2].map((at) => ({ at, label: `${at}M` })),
        yTicks: [0.5, 1, 1.5, 2].map((at) => ({ at, label: `${at}M` })),
        xLabel: "USDC in the pool", yLabel: "USDT in the pool",
        layers: [
          { kind: "line", tone: "grey", dash: true, points: [[0, 2], [2, 0]], label: "X + Y = K: no price impact, until one side runs out", labelAt: [1.05, 1.18] },
          { kind: "line", build: 1, tone: "purple", points: range(0.5, 2, 40).map((x) => [x, 1 / x]), label: "X × Y = K", labelAt: [0.56, 1.92] },
          { kind: "line", build: 2, tone: "green", points: range(0.03, 1.985, 120).map((x) => [x, stableY(x, D1)]).filter(([, y]) => y <= 2.05), label: "StableSwap", labelAt: [0.08, 1.42] },
          { kind: "dot", build: 2, tone: "white", at: [1, 1] },
          { kind: "text", build: 3, at: [1.32, 1.86], label: `10,000 USDC in: ${f2(cpssOut)} USDT from X × Y = K`, tone: "purple" },
          { kind: "text", build: 3, at: [1.32, 1.74], label: `and ${f2(ssOut)} USDT from StableSwap`, tone: "green" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "StableSwap: deep at the [peg], and only there",
        gains: [
          { name: "Near-zero price impact at the peg", text: `10,000 USDC buys ${f2(ssOut)} USDT` },
          { name: "Fits any pair that should trade near 1:1", text: "Stablecoins, and SOL against its staked forms" },
          { name: "Still never runs out", text: "Far from 1:1 the curve bends like X × Y = K" },
        ],
        costs: [
          { name: "Only for pegged pairs", text: "A volatile pair would leave the flat middle at once" },
          { name: "A broken peg lands on LPs", text: "Traders sell the failing coin into the pool, and LPs end up holding it" },
          { name: "One more setting to choose", text: "Too much amplification and the pool runs dry of one coin quickly" },
        ],
      },

      // ---- Design 4: concentrated liquidity.
      {
        type: "statement",
        heading: "Design 4: [concentrated liquidity]",
        sub: "Uniswap v3 in May 2021. On Solana, Orca Whirlpools from April 2022 and Raydium CLMM from August 2022",
      },
      {
        type: "plot",
        heading: "The same deposit, in a range, is [5.4× deeper]",
        sub: "Chapter 15's 500 ACME and 1,125 USDC, placed by one LP between $1.50 and $3.375 instead of from $0 to infinity",
        x: [1, 5], xLog: true, y: [0, 4800],
        xTicks: priceTicks,
        yTicks: [750, 2000, 4000].map((at) => ({ at, label: money(at) })),
        xLabel: "ACME price (log scale)", yLabel: "Depth",
        legend: [{ tone: "mint", name: "Held as USDC" }, { tone: "lavender", name: "Held as ACME" }, { tone: "grey", name: "X × Y = K, same deposit" }],
        layers: [
          { kind: "bar", x0: 1, x1: PRICE, y1: L_CP, tone: "mint", grow: true, until: 1 },
          { kind: "bar", x0: PRICE, x1: 5, y1: L_CP, tone: "lavender", grow: true, until: 1 },
          { kind: "text", at: [1.04, 1000], label: "X × Y = K: 750", tone: "plain" },
          { kind: "bar", build: 1, x0: 1, x1: 5, y1: L_CP, tone: "grey" },
          { kind: "bar", build: 1, x0: LO, x1: PRICE, y1: L_CL, tone: "mint", grow: true },
          { kind: "bar", build: 1, x0: PRICE, x1: HI, y1: L_CL, tone: "lavender", grow: true, until: 2 },
          { kind: "text", build: 1, at: [1.04, 4420], label: `$1.50 to $3.375: depth ${money(L_CL)}, ${f1(L_CL / L_CP)}× more`, tone: "plain" },
          { kind: "vline", at: PRICE, label: "PRICE", tone: "green", moves: [{ build: 2, at: [clPrice] }, { build: 3, at: [3.5] }] },
          // Bob's buy turns the slice between $2.25 and the new price into USDC.
          { kind: "bar", build: 2, x0: PRICE, x1: clPrice, y1: L_CL, tone: "mint", until: 3 },
          { kind: "bar", build: 2, x0: clPrice, x1: HI, y1: L_CL, tone: "lavender", until: 3 },
          { kind: "text", build: 2, until: 3, at: [3.42, 3000], label: `Bob's 100 USDC: ${f1(clOut)} ACME`, tone: "green" },
          { kind: "text", build: 2, until: 3, at: [3.42, 2740], label: `price to $${f2(clPrice)}, not $${f2(cpPrice)}`, tone: "green" },
          { kind: "bar", build: 3, x0: PRICE, x1: HI, y1: L_CL, tone: "mint" },
          { kind: "text", build: 3, at: [3.56, 3000], label: "At $3.50, out of range:", tone: "purple" },
          { kind: "text", build: 3, at: [3.56, 2740], label: `${money(clAt350)} USDC, no fees`, tone: "purple" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "Concentrated liquidity: [deeper], and more work",
        gains: [
          { name: `${f1(L_CL / L_CP)}× the depth from the same deposit`, text: `Bob gets ${f1(clOut)} ACME for his 100 USDC, not ${f1(cpOut)}` },
          { name: "More fees per dollar", text: "In range, a position earns its share of every fee on a fraction of the capital" },
          { name: "LPs choose their range and fee tier", text: "Narrow for pegged pairs, wide for volatile ones" },
        ],
        costs: [
          { name: "Out of range earns nothing", text: "And the position is all one token: past $3.375 it holds only USDC" },
          { name: "More impermanent loss per dollar", text: `At $3.50: ${money(clAt350)} USDC, against $${money(cpAt350)} for X × Y = K and $${money(holdAt350)} held` },
          { name: "Ranges need managing", text: "Moving a range is a withdrawal and a new deposit, so active LPs run bots" },
          { name: "Swaps carry more accounts", text: "A Solana swap lists, up front, every tick array account it may cross" },
        ],
      },

      // ---- Design 5: price bins.
      {
        type: "statement",
        heading: "Design 5: [price bins] and dynamic fees",
        sub: "Meteora DLMM, in beta from December 2023, after Trader Joe's Liquidity Book",
      },
      {
        type: "plot",
        heading: "Liquidity sits in [bins], each at one price",
        sub: "The same 500 ACME and 1,125 USDC in 17 bins 5% apart: USDC below the price, ACME above, both in the active bin",
        x: [1.42, 3.6], xLog: true, y: [0, 230],
        xTicks: [1.5, 2.25, 3.375].map((at) => ({ at, label: `$${at}` })),
        yTicks: [50, 100, 150, 200].map((at) => ({ at, label: `$${at}` })),
        xLabel: "ACME price (log scale)", yLabel: "Value in the bin",
        legend: [{ tone: "mint", name: "USDC" }, { tone: "lavender", name: "ACME" }],
        layers: [
          ...bins,
          // The active bin, $2.25: half a share of USDC under half a share of ACME.
          binBar(0, 0, usdcPerBin / 2, "mint", { grow: true }),
          binBar(0, usdcPerBin / 2, usdcPerBin, "lavender", { until: 1 }),
          binBar(1, 0, acmePerBin * binPrice(1), "lavender", { grow: true, until: 1 }),
          { kind: "vline", at: PRICE, label: "ACTIVE BIN", tone: "green", moves: [{ build: 1, at: [binPrice(1)] }] },
          // Bob's 99.7 USDC buys the active bin's ACME, then part of the next bin's.
          binBar(0, usdcPerBin / 2, usdcPerBin, "mint", { build: 1 }),
          binBar(1, 0, leftover, "mint", { build: 1 }),
          binBar(1, leftover, leftover + (acmePerBin - nextAcme) * binPrice(1), "lavender", { build: 1 }),
          { kind: "text", build: 1, at: [1.47, 214], label: `Bob: ${f1(activeAcme)} ACME at $2.25, then ${f1(nextAcme)} at $${f2(binPrice(1))}`, anchor: "start", tone: "green" },
          { kind: "text", build: 1, at: [1.47, 196], label: `${f1(binOut)} ACME in all: no price impact inside a bin`, anchor: "start", tone: "green" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "Price bins: LPs [shape] the market",
        gains: [
          { name: "No price impact inside a bin", text: "A bin trades at one price until its tokens run out" },
          { name: "LPs shape their liquidity", text: "Spread evenly, piled near the price, or at the edges to buy dips and sell rallies" },
          { name: "Fees rise with volatility", text: "A dynamic fee on top of the base fee grows as trades cross bins quickly" },
          { name: "A home for new tokens", text: "Launch pools seed bins of the new token only, above the opening price" },
        ],
        costs: [
          { name: "Still a range to manage", text: "Bins the price has left hold one token and earn nothing" },
          { name: "Traders can't predict the fee", text: "A swap in a fast market pays more than the same swap an hour later" },
          { name: "Coarse steps cost precision", text: "Between bins the price jumps a whole step: 5% here" },
        ],
      },

      // ---- Design 6: oracle pricing and prop AMMs, with Chapter 16's market.
      {
        type: "statement",
        heading: "Design 6: the market maker [quotes] from an oracle",
        sub: "Lifinity from January 2022; after SolFi in October 2024, prop AMMs such as HumidiFi, Tessera V and BisonFi. Chapter 16 builds one",
      },
      {
        type: "plot",
        heading: "The price comes from an [oracle], not the pool",
        sub: "Chapter 16: Maria stocks 1,000 NVDAx and 200,000 USDC, and quotes 10 basis points either side of the oracle price",
        x: [162, 174], y: [0, 1500],
        xTicks: [162, 165, 168, 170, 173].map((at) => ({ at, label: `$${at}` })),
        yTicks: [500, 1000].map((at) => ({ at, label: money(at) })),
        xLabel: "NVDAx price (USDC)", yLabel: "NVDAx Maria will trade",
        legend: [{ tone: "mint", name: "Bid: Maria's USDC" }, { tone: "lavender", name: "Ask: Maria's NVDAx" }],
        layers: [
          { kind: "vline", at: 165, label: "ORACLE", tone: "green", moves: [{ build: 2, at: [170] }] },
          // 200,000 USDC buys 200,000 ÷ 164.835 ≈ 1,213 NVDAx at the bid.
          { kind: "bar", x0: 164.1, x1: 164.835, y1: 200000 / 164.835, tone: "mint", grow: true, label: "Bid $164.835", labelSide: "left", moves: [{ build: 2, at: [169.1] }] },
          { kind: "bar", x0: 165.165, x1: 165.9, y1: 1000, tone: "lavender", grow: true, until: 1, label: "Ask $165.165", labelSide: "right" },
          // Alice buys 5 at the ask: 995 left, and the quote does not move.
          { kind: "bar", build: 1, x0: 165.165, x1: 165.9, y1: 995, tone: "lavender", label: "Ask $165.165", labelSide: "right", moves: [{ build: 2, at: [170.165] }] },
          { kind: "text", build: 1, until: 2, at: [167.3, 1360], label: "Alice buys 5 NVDAx at $165.165:", tone: "green" },
          { kind: "text", build: 1, until: 2, at: [167.3, 1280], label: "a buyer of 500 pays the same", tone: "green" },
          { kind: "text", build: 2, at: [162.2, 1420], label: "NVIDIA reprices to $170: the quote moves with the oracle,", tone: "green" },
          { kind: "text", build: 2, at: [162.2, 1340], label: "and no trade had to move it", tone: "green" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "Prop AMMs: one firm, the [tightest] quotes",
        gains: [
          { name: "No price impact", text: "Any size up to the inventory trades at the quoted price" },
          { name: "Spreads like the largest exchanges", text: "Median SOL fill 0.72 basis points from the best centralized price (Jump, March 2026)" },
          { name: "No stale price to pick off", text: "The firm moves its quote whenever the market moves" },
          { name: "Re-quoting is cheap on Solana", text: "A price update is one small instruction, sent as often as every slot" },
        ],
        costs: [
          { name: "One firm's capital", text: "Nobody else can deposit, or share the spread" },
          { name: "Needs a price from elsewhere", text: "No oracle exists for a token launched today" },
          { name: "The firm chooses whom to fill", text: "It can widen its spread, pause, or turn away fast traders" },
          { name: "Private pricing", text: "Over 95% of HumidiFi's volume arrives through aggregators (Messari, 2025)" },
        ],
      },

      // ---- Bob's trade across the designs.
      {
        type: "plot",
        heading: "Bob's 100 USDC, with the [same capital] in each design",
        sub: "500 ACME and 1,125 USDC at $2.25, 0.3% fee on the pools. The prop AMM bar assumes an oracle price for ACME, which a token launched today lacks",
        x: [0, 4], y: [0, 52],
        xTicks: [
          { at: 0.5, label: "X × Y = K" }, { at: 1.5, label: "Concentrated, $1.50 to $3.375" },
          { at: 2.5, label: "Bins, 5% apart" }, { at: 3.5, label: "Prop AMM, 10 bp spread" },
        ],
        yTicks: [10, 20, 30, 40, 50].map((at) => ({ at, label: String(at) })),
        yLabel: "ACME Bob receives",
        layers: [
          { kind: "bar", x0: 0.18, x1: 0.82, y1: cpOut, tone: "grey", grow: true, label: `${f1(cpOut)} · price to $${f2(cpPrice)}`, labelTone: "plain" },
          { kind: "bar", build: 1, x0: 1.18, x1: 1.82, y1: clOut, tone: "lavender", grow: true, label: `${f1(clOut)} · price to $${f2(clPrice)}`, labelTone: "lavender" },
          { kind: "bar", build: 2, x0: 2.18, x1: 2.82, y1: binOut, tone: "lavender", grow: true, label: `${f1(binOut)} · price to $${f2(binPrice(1))}`, labelTone: "lavender" },
          { kind: "bar", build: 3, x0: 3.18, x1: 3.82, y1: propOut, tone: "green", grow: true, label: `${f1(propOut)} · price stays $2.25`, labelTone: "green" },
        ],
      },

      // ---- How LPs get paid.
      {
        type: "statement",
        heading: "Without fees, an LP [trails holding]",
        sub: "Fees and rewards are a passive LP's only income. Two costs work against them: impermanent loss, and the loss to arbitrage",
      },
      {
        type: "chart",
        heading: "Impermanent loss: never [ahead] of holding",
        sub: "Chapter 15: Alice's $450 position at withdrawal, against holding the same tokens, at different ACME prices",
        x: [1, 9], xStep: 1,
        y: [-250, 100], yStep: 50,
        xLabel: "ACME's price at withdrawal",
        yLabel: "LP minus holding ($)",
        marks: [{ at: 2.25, label: "DEPOSIT $2.25" }],
        series: [
          { tone: "purple", label: "No fees", points: [[1.13, -19], [1.69, -4], [2.25, 0], [2.81, -3], [4.5, -39], [9, -225]], labelAt: [1.1, -60] },
          { tone: "green", label: "With $50 of fees", points: [[1.13, 31], [1.69, 46], [2.25, 50], [2.81, 47], [4.5, 11], [9, -175]], labelAt: [5.0, 60] },
        ],
      },
      {
        type: "plot",
        heading: "The loss to [arbitrage] is paid on every move",
        sub: "When the market moves, an arbitrageur trades the pool to the new price at its old one. On X × Y = K that costs σ²/8 of the pool a day, for daily moves of σ (Milionis et al., 2022, arbitrageurs paying no fee)",
        x: [0, 20], y: [0, 24],
        xTicks: [0, 5, 10, 15, 20].map((at) => ({ at, label: `${at}%` })),
        yTicks: [5, 10, 15, 20].map((at) => ({ at, label: `${at}%` })),
        xLabel: "Daily volume, as a share of the pool", yLabel: "Share of the pool a year",
        layers: [
          { kind: "line", tone: "green", points: [[0, 0], [20, feeYear(20)]], label: "Fee income at 0.3%", labelAt: [12.6, 17], anchor: "end" },
          { kind: "line", build: 1, tone: "grey", points: [[0, lvrYear(0.02)], [20, lvrYear(0.02)]], label: `Loss at 2% daily moves: ${f1(lvrYear(0.02))}% a year`, labelAt: [8.5, lvrYear(0.02) + 1] },
          { kind: "dot", build: 1, tone: "white", at: [breakEven(0.02), lvrYear(0.02)], label: `Breaks even at ${f1(breakEven(0.02))}%`, dx: 12, dy: -14, anchor: "start" },
          { kind: "line", build: 2, tone: "purple", points: [[0, lvrYear(0.05)], [20, lvrYear(0.05)]], label: `Loss at 5% daily moves: ${f1(lvrYear(0.05))}% a year`, labelAt: [12.2, lvrYear(0.05) - 1.4] },
          { kind: "dot", build: 2, tone: "purple", at: [breakEven(0.05), lvrYear(0.05)], label: `Needs ${f1(breakEven(0.05))}% of the pool traded daily`, dx: -16, dy: -16, anchor: "end" },
        ],
      },
      {
        type: "numbered",
        heading: "The claim holds, with [three] refinements",
        sub: "“Providing liquidity without fees loses, and fees or rewards are the only offset”",
        cards: [
          { name: "Against holding, yes", text: "Impermanent loss is zero at the deposit price and negative at every other. Against holding USDC alone, an LP still gains if the token rises" },
          { name: "The cost recurs", text: "Impermanent loss disappears if the price comes back. The loss to arbitrage is paid on every move, and only the fees on those same trades offset it" },
          { name: "Market making itself can pay", text: "A prop AMM earns its spread because it re-quotes as the market moves. Passive LPs lose because arbitrageurs set their price for them" },
        ],
      },
      {
        type: "timeline",
        heading: "How LP pay [evolved]",
        events: [
          { date: "2018", name: "A flat fee", text: "0.3% of every trade, kept in the pool", tone: "white" },
          { date: "2020", name: "Liquidity mining", text: "Rewards in a token, on top of fees", tone: "mint" },
          { date: "2021", name: "Fee tiers", text: "LPs pick 0.05%, 0.3% or 1% per pool", tone: "lavender" },
          { date: "2021", name: "Concentration", text: "More fee per dollar, more loss per dollar", tone: "white" },
          { date: "2022", name: "Oracle pricing", text: "Lifinity moves the price before arbitrageurs can", tone: "mint" },
          { date: "2023", name: "Dynamic fees", text: "Meteora DLMM charges more when prices move fast", tone: "lavender" },
          { date: "2024", name: "Prop AMMs", text: "No outside LPs: the firm keeps the spread", tone: "white" },
        ],
      },
      {
        type: "tradeoffs",
        heading: "Rewards [pay] for liquidity until fees can",
        gainsTitle: "What rewards do",
        costsTitle: "What they cost",
        gains: [
          { name: "Deep pools on day one", text: "Meteora proposed 10% of its MET token for LPs, paid out from January 2024" },
          { name: "Cover the gap while volume grows", text: "A reward can pay the loss to arbitrage until fees are large enough to" },
        ],
        costs: [
          { name: "Someone pays", text: "New tokens dilute the venue's holders, or a project pays from its treasury" },
          { name: "Liquidity leaves when rewards end", text: "LPs who came for the reward move to the next pool that offers one" },
        ],
      },

      // ---- Where things stand.
      {
        type: "allocation",
        heading: "Prop AMMs grew to [62%] of Solana spot DEX volume",
        sub: "From Q1 2025 to Q1 2026 (Blockworks). By October 2026 the share was 31%, as trading in new tokens, which passive pools carry, grew (Crypto Briefing)",
        delay: 900,
        parts: [
          { tone: "mint", name: "Prop AMMs", fromText: "Q1 2025", text: "Q1 2026: mostly SOL against USDC and USDT", value: 62, from: 27 },
          { tone: "lavender", name: "Every other venue", fromText: "Q1 2025", text: "Q1 2026: pools of every design, and order books", value: 38, from: 73 },
        ],
      },
      {
        type: "matrix",
        heading: "Six designs [side by side]",
        columns: ["Who sets the price", "Who supplies liquidity", "An LP's work", "Fits"],
        rows: [
          { name: "Order book", cells: ["Each maker's posted orders", "Professional makers", "Re-post on every move", "Liquid pairs"] },
          { name: "X × Y = K", cells: ["The pool's balances", "Anyone", "None", "New and little-traded tokens"] },
          { name: "StableSwap", cells: ["Balances, flat near 1:1", "Anyone", "None", "Stablecoins, staked SOL"] },
          { name: "Concentrated", cells: ["Balances inside ranges", "Anyone, per range", "Choose and move ranges", "Liquid pairs"] },
          { name: "Price bins", cells: ["The active bin", "Anyone, per bin", "Shape and move bins", "Launches, volatile pairs"] },
          { name: "Prop AMM", cells: ["An oracle, plus the firm's spread", "One firm", "The firm runs it", "SOL against dollars"] },
        ],
      },
      {
        type: "panels",
        heading: "Where each design keeps its [depth]",
        sub: "Depth against price, drawn to shape rather than to scale: mint is held as USDC, lavender as the other token",
        panels: [
          {
            name: "Order book", text: "Separate orders at chosen prices, a spread between them",
            x: [0, 10], y: [0, 10],
            layers: [
              ...[[2.6, 3], [3.4, 5], [4.2, 7]].map(([x, h]) => ({ kind: "bar", x0: x - 0.3, x1: x + 0.3, y1: h, tone: "mint" })),
              ...[[5.8, 6], [6.6, 4], [7.6, 8]].map(([x, h]) => ({ kind: "bar", x0: x - 0.3, x1: x + 0.3, y1: h, tone: "lavender" })),
            ],
          },
          {
            name: "X × Y = K", text: "The same thin depth at every price",
            x: [0, 10], y: [0, 10],
            layers: [{ kind: "bar", x0: 0, x1: 5, y1: 2, tone: "mint" }, { kind: "bar", x0: 5, x1: 10, y1: 2, tone: "lavender" }],
          },
          {
            name: "StableSwap", text: "Very deep around 1:1, thin away from it",
            x: [0, 10], y: [0, 10],
            layers: range(0.25, 9.75, 19).map((x) => ({
              kind: "bar", x0: x - 0.25, x1: x + 0.25, y1: 0.8 + 8.6 * Math.exp(-((x - 5) ** 2) / 1.2), tone: x < 5 ? "mint" : "lavender",
            })),
          },
          {
            name: "Concentrated", text: "Each LP's range stacks on the others'",
            x: [0, 10], y: [0, 10],
            layers: [
              [1, 9, 2], [3, 7.5, 2.5], [4, 6, 3],
            ].flatMap(([a, b, h], i, all) => {
              const base = all.slice(0, i).reduce((s, r) => s + r[2], 0);
              return [
                { kind: "bar", x0: a, x1: 5, y0: base, y1: base + h, tone: "mint", gap: 0 },
                { kind: "bar", x0: 5, x1: b, y0: base, y1: base + h, tone: "lavender", gap: 0 },
              ];
            }),
          },
          {
            name: "Price bins", text: "One price per bin, in the shape LPs choose",
            x: [0, 10], y: [0, 10],
            layers: range(1, 9, 8).map((x) => ({
              kind: "bar", x0: x - 0.42, x1: x + 0.42, y1: 2 + 6 * Math.exp(-((x - 5) ** 2) / 6), tone: x < 5 ? "mint" : x > 5 ? "lavender" : "green",
            })),
          },
          {
            name: "Prop AMM", text: "All the inventory at the quote, which follows the oracle",
            x: [0, 10], y: [0, 10],
            layers: [
              { kind: "bar", x0: 4.2, x1: 4.9, y1: 9, tone: "mint" },
              { kind: "bar", x0: 5.1, x1: 5.8, y1: 8, tone: "lavender" },
              { kind: "vline", at: 5, tone: "green" },
            ],
          },
        ],
      },
      {
        type: "cards",
        tone: "light",
        tag: "Which design for which market",
        cards: [
          { tone: "white", icon: "tpl:propamm-oracle", name: "SOL against dollars", text: "Prop AMMs and order books: an oracle price exists, and firms compete to quote it" },
          { tone: "lavender", icon: "tpl:savings", name: "Stablecoins", text: "StableSwap, or concentrated ranges held tight around 1:1" },
          { tone: "mint", icon: "tpl:amm-instant", name: "A token launched today", text: "Price bins or X × Y = K: no oracle yet, and a pool quotes from the first trade" },
          { tone: "white", icon: "tpl:amm-pool", name: "Little-traded tokens", text: "X × Y = K: a pool nobody has to manage" },
        ],
      },

      {
        type: "qr",
        heading: "Building [Financial Software] on Solana",
        url: "solanabook.org",
        qr: "../assets/qr-solanabook.svg",
        cover: "../assets/book-cover.jpg",
        items: [
          "The definitive guide to building financial products on the most active blockchain",
          "Options trading, Exchanges, Betting Markets, Perpetual Futures.",
          "#3 in “Financial Engineering” category on Amazon",
        ],
      },
      {
        type: "follow",
        tag: "Follow Quicknode on X",
        lead: "To [learn] more on Solana development:",
        handle: "[@QuicknodeSolana]",
        thanks: "Thanks!",
      },
    ],
  };
})();
