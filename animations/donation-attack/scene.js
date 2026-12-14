// The donation attack as an animated scene, in three parts. First, how a pool
// prices its shares: Alice opens a pool of ACME, a made-up token, Alice and
// Bob deposit, and the pool earns. Second, Mallory joins and sends ACME
// straight to the vault, which raises the share price but loses her money,
// because the gain is shared with every holder. Third, the story starts again
// from an empty pool, where Mallory owns every share and Bob's deposit rounds
// down to nothing.
//
// The pool here prices shares from its vault's ACME balance, the mistake the
// attack needs (Chapter 9, The Adversary, "The Empty Pool"). Shares are whole
// numbers: a deposit's shares are rounded down to a whole share. The steps
// follow the order a deposit handler does its work: price the pool, take the
// ACME in, mint the shares last. A withdrawal burns first, then pays out.

(function () {
  const WIDTH = 1120;
  const HEIGHT = 630;
  const curve = AccountAnimation.clusterCurve(WIDTH, { top: 62, drop: 60, control: 700 / WIDTH });
  const rounded = AccountAnimation.rounded;

  // A public-key account hugs its dot: the dot sits on the curve over the
  // box's right edge, and the box top 9.3 below it.
  function onCurve(kind, title, x, w) {
    const cx = x + w - 8;
    const cy = curve.yAt(cx);
    return { kind, title, x, w, y: cy + 9.3, dot: { cx, cy }, onCurve: true };
  }

  // A derived account hangs at a given top, its dot and seed list above it.
  function derived(kind, title, x, y, w, seeds) {
    const three = seeds.length === 3;
    return {
      kind, title, x, y, w,
      dot: { cx: x + 8, cy: y - (three ? 18.5 : 14) },
      seeds: { x: x + 18, y: y - (three ? 24 : 15), lines: seeds },
    };
  }

  // Heights of the boxes in full, for stacking.
  const tall = (lines) => 21 + lines * 12 + 7;
  const GAP2 = 28.6;

  const COLUMN = {
    alice: [60, 150],
    bob: [290, 150],
    mallory: [520, 150],
    program: [830, 240],
  };

  const alice = onCurve("wallet", "Alice", ...COLUMN.alice);
  const bob = onCurve("wallet", "Bob", ...COLUMN.bob);
  const mallory = onCurve("wallet", "Mallory", ...COLUMN.mallory);
  const slot = (person, n) => person.y + 77 * n;

  const acme = (owner, person, column) =>
    derived("token", `${owner}'s ACME`, column[0], slot(person, 1), column[1], [`${owner.toUpperCase()}'S ADDRESS +`, "TOKEN PROGRAM +", "ACME MINT"]);
  const shares = (owner, person, column) =>
    derived("token", `${owner}'s shares`, column[0], slot(person, 2), column[1], [`${owner.toUpperCase()}'S ADDRESS +`, "TOKEN PROGRAM +", "SHARE MINT"]);

  const program = onCurve("program", "ACME pool program", ...COLUMN.program);
  const pool = derived("struct", "pool", COLUMN.program[0], program.y + 60 + GAP2, COLUMN.program[1], ['"POOL" +', "INDEX"]);
  const vault = derived("token", "ACME vault", COLUMN.program[0], pool.y + tall(3) + GAP2, COLUMN.program[1], ["POOL'S ADDRESS + TOKEN", "PROGRAM + ACME MINT"]);
  const shareMint = derived("mint", "share mint", COLUMN.program[0], vault.y + tall(2) + GAP2, COLUMN.program[1], ['"SHARE_MINT" +', "POOL'S ADDRESS"]);

  const accounts = {
    alice,
    aliceAcme: acme("Alice", alice, COLUMN.alice),
    aliceShares: shares("Alice", alice, COLUMN.alice),
    bob,
    bobAcme: acme("Bob", bob, COLUMN.bob),
    bobShares: shares("Bob", bob, COLUMN.bob),
    mallory,
    malloryAcme: acme("Mallory", mallory, COLUMN.mallory),
    malloryShares: shares("Mallory", mallory, COLUMN.mallory),
    program, pool, vault, shareMint,
  };
  for (const [id, acc] of Object.entries(accounts)) acc.id = id;
  const A = accounts;

  // ---- Arrows --------------------------------------------------------------
  // Each person's lane runs down the gap to the right of their column; the
  // corridor runs beneath the three people; the program's lane runs down the
  // gap left of the program column.

  const LANE = { alice: 250, bob: 480, mallory: 730, program: 800 };
  const CORRIDOR = 330;
  const right = (acc, dy = 20) => [acc.x + acc.w + 2, acc.y + dy];
  const left = (acc, dy = 26) => [acc.x - 2, acc.y + dy];

  // From a person's account, down their lane, along the corridor, and into
  // the left of an account in the program's column.
  function across(from, lane, to) {
    const [sx, sy] = right(from);
    const [ex, ey] = left(to);
    return rounded([[sx, sy], [lane, sy], [lane, CORRIDOR], [LANE.program, CORRIDOR], [LANE.program, ey], [ex, ey]]);
  }

  // The reverse: from the program's column back to a person's account.
  function back(from, lane, to) {
    const [sx, sy] = left(from);
    const [ex, ey] = right(to);
    return rounded([[sx, sy], [LANE.program, sy], [LANE.program, CORRIDOR], [lane, CORRIDOR], [lane, ey], [ex, ey]]);
  }

  const below = { dx: 0, dy: 22, anchor: "middle" };

  const transfer = (from, fromValue, to, toValue, arrow) => ({
    type: "transfer",
    alone: true,
    from: { id: from, value: fromValue, key: fromValue && from === "shareMint" ? "supply" : undefined },
    to: { id: to, value: toValue, key: toValue && to === "shareMint" ? "supply" : undefined },
    arrow,
  });

  // The share price is not stored: the pool works it out from the vault each
  // time. It is drawn as a note, in italics, so it doesn't read as a field.
  const price = (value) => ({ type: "set", changes: [{ id: "pool", key: "share price", value }] });

  // ---- Lines ---------------------------------------------------------------

  const sol = (text) => ({ text, style: "sol" });
  const balance = (text) => ({ text, style: "balance" });
  const field = (text) => ({ text });
  const note = (text) => ({ text, style: "note" });

  const HANDLERS = ["initialize_pool()", "deposit()", "withdraw()"];

  const openPool = [
    {
      type: "create", id: "pool",
      lines: [field("index: 0"), note("share price: none yet"), note("= ACME in vault ÷ share supply")],
    },
    { type: "create", id: "vault", lines: [balance("0 ACME"), note("authority: the pool")] },
    { type: "create", id: "shareMint", lines: [field("supply: 0 shares"), note("mint authority: the pool")] },
  ];

  // ---- Steps ---------------------------------------------------------------

  const steps = [
    // ---- Part 1: how a pool prices its shares.
    {
      title: "This is [Solana Devnet]",
      caption:
        "It is a global computer\nFinancial products are programs that run on this computer\n" +
        "All data is stored in accounts\nEach account has an address\n" +
        "Some addresses are public keys, others are made from ‘seeds’ chosen by programmers",
      actions: [],
    },
    {
      title: "Meet [Alice]",
      caption:
        "Each rounded box is an account. Alice's sits at her address, the dot on the curve, and holds " +
        "1 SOL: Solana's own currency, which pays for her transactions.",
      actions: [{ type: "show", ids: ["alice"], lines: { alice: [sol("1 SOL")] }, focus: "all" }],
    },
    {
      title: "Alice has 100 [ACME]",
      caption:
        "ACME is a made-up token. Alice keeps hers in a token account of her own. Every kind of token is " +
        "defined by a mint, one of the three names its address is worked out from.",
      actions: [{ type: "show", ids: ["aliceAcme"], lines: { aliceAcme: [balance("100 ACME")] }, focus: "all" }],
    },
    {
      key: "program",
      title: "Programs are [accounts] too",
      caption:
        "A program is an account that holds code. This one runs pools of ACME, and each line is an instruction " +
        "handler anyone can call by sending a transaction.",
      actions: [{ type: "show", ids: ["program"], lines: { program: HANDLERS.map(field) }, focus: "all" }],
    },
    {
      title: "Alice runs [initialize_pool()]",
      caption:
        "The pool gets a vault, a token account the program controls, and a mint for its shares. A share's price " +
        "is worked out, not stored: the ACME in the vault divided by the shares that exist.",
      actions: [
        { type: "call", handler: "initialize_pool()", focus: ["alice", "program"] },
        ...openPool,
      ],
    },
    {
      title: "Alice runs [deposit()]",
      caption:
        "An empty pool gives one share per ACME, so Alice's 100 ACME will buy 100 shares. Her 100 ACME goes " +
        "into the vault, and her share account is created.",
      actions: [
        { type: "call", handler: "deposit()", focus: ["alice", "aliceAcme", "program", "pool", "vault", "shareMint"] },
        { type: "create", id: "aliceShares", lines: [balance("0 shares")] },
        transfer("aliceAcme", "0 ACME", "vault", "100 ACME", {
          id: "aliceIn", d: across(A.aliceAcme, LANE.alice, vault),
          coinNear: { x: 520, y: CORRIDOR }, label: ["deposit()", "100 ACME"], labelAt: below,
        }),
      ],
    },
    {
      title: "Alice gets 100 [shares]",
      caption: "Last, the share mint mints 100 shares into Alice's account. 100 ACME ÷ 100 shares: one share is worth 1.00 ACME.",
      actions: [
        transfer("shareMint", "100 shares", "aliceShares", "100 shares", {
          id: "aliceMint", d: back(shareMint, LANE.alice, A.aliceShares),
          coinNear: { x: 520, y: CORRIDOR }, label: ["100 shares"], labelAt: below,
        }),
        price("1.00 ACME"),
      ],
    },
    {
      title: "Bob runs [deposit()]",
      caption:
        "Bob deposits 900 ACME. After the first deposit, shares = deposit × shares ÷ ACME in the vault, rounded " +
        "down to a whole share: 900 × 100 ÷ 100 = 900 shares.",
      actions: [
        { type: "show", ids: ["bob", "bobAcme"], lines: { bob: [sol("1 SOL")], bobAcme: [balance("900 ACME")] }, focus: "shown" },
        { type: "call", handler: "deposit()", focus: ["bob", "bobAcme", "program", "pool", "vault", "shareMint"] },
        { type: "create", id: "bobShares", lines: [balance("0 shares")] },
        transfer("bobAcme", "0 ACME", "vault", "1,000 ACME", {
          id: "bobIn", d: across(A.bobAcme, LANE.bob, vault),
          coinNear: { x: 640, y: CORRIDOR }, label: ["deposit()", "900 ACME"], labelAt: below,
        }),
      ],
    },
    {
      title: "Bob gets 900 [shares]",
      caption:
        "1,000 ACME ÷ 1,000 shares is still 1.00 ACME a share. A deposit doesn't change the price: ACME and " +
        "shares go up in the same ratio.",
      actions: [
        transfer("shareMint", "1,000 shares", "bobShares", "900 shares", {
          id: "bobMint", d: back(shareMint, LANE.bob, A.bobShares),
          coinNear: { x: 640, y: CORRIDOR }, label: ["900 shares"], labelAt: below,
        }),
        price("1.00 ACME"),
      ],
    },
    {
      title: "The pool [earns] 100 ACME",
      caption:
        "Fees or interest, however this pool earns, arrive with no new shares: 1,100 ÷ 1,000 is 1.10 ACME a " +
        "share. This is how a price is meant to rise. The pool can't tell earnings from ACME somebody just sent it.",
      actions: [
        { type: "call", handler: null, focus: ["aliceShares", "bobShares", "pool", "vault", "shareMint"] },
        { type: "set", changes: [{ id: "vault", value: "1,100 ACME" }] },
        price("1.10 ACME"),
      ],
    },

    // ---- Part 2: a donation on its own loses money.
    {
      title: "Mallory runs [deposit()]",
      caption: "Mallory deposits 1,100 ACME. 1,100 × 1,000 ÷ 1,100 = 1,000 shares: half the pool.",
      actions: [
        { type: "show", ids: ["mallory", "malloryAcme"], lines: { mallory: [sol("1 SOL")], malloryAcme: [balance("3,300 ACME")] }, focus: "shown" },
        { type: "call", handler: "deposit()", focus: ["mallory", "malloryAcme", "program", "pool", "vault", "shareMint"] },
        { type: "create", id: "malloryShares", lines: [balance("0 shares")] },
        transfer("malloryAcme", "2,200 ACME", "vault", "2,200 ACME", {
          id: "malloryIn", d: across(A.malloryAcme, LANE.mallory, vault),
          coinNear: { x: 765, y: CORRIDOR }, label: ["deposit()", "1,100 ACME"], labelAt: below,
        }),
      ],
    },
    {
      title: "Mallory gets 1,000 [shares]",
      caption: "2,200 ACME ÷ 2,000 shares: still 1.10 ACME a share.",
      actions: [
        transfer("shareMint", "2,000 shares", "malloryShares", "1,000 shares", {
          id: "malloryMint", d: back(shareMint, LANE.mallory, A.malloryShares),
          coinNear: { x: 765, y: CORRIDOR }, label: ["1,000 shares"], labelAt: below,
        }),
        price("1.10 ACME"),
      ],
    },
    {
      title: "Mallory sends 2,200 ACME [straight to the vault]",
      caption:
        "An ordinary token transfer: anyone can send tokens to any token account. The pool program never runs, " +
        "so no shares are minted. 4,400 ACME ÷ 2,000 shares: the price doubles to 2.20 ACME.",
      actions: [
        { type: "call", handler: null, focus: ["mallory", "malloryAcme", "malloryShares", "aliceShares", "bobShares", "pool", "vault", "shareMint"] },
        transfer("malloryAcme", "0 ACME", "vault", "4,400 ACME", {
          id: "donation", d: across(A.malloryAcme, LANE.mallory, vault),
          coinNear: { x: 765, y: CORRIDOR }, label: ["transfer", "2,200 ACME"], labelAt: below,
        }),
        price("2.20 ACME"),
      ],
    },

    // ---- Part 3: the attack, from an empty pool. Starts again from the
    // program alone, before Alice's pool existed.
    {
      from: "program",
      title: "A new pool [opens]",
      caption: "Start again: the same program, and a new pool with nothing in its vault and no shares.",
      actions: [
        { type: "hide", ids: ["alice", "aliceAcme"] },
        { type: "call", handler: "initialize_pool()", focus: ["program"] },
        ...openPool,
      ],
    },
    {
      title: "Bob [sends] a deposit",
      caption:
        "Bob signs a transaction to deposit 1,000 ACME, the pool's first deposit. Before it lands, " +
        "Mallory sees it waiting.",
      actions: [
        { type: "show", ids: ["bob", "bobAcme"], lines: { bob: [sol("1 SOL")], bobAcme: [balance("1,000 ACME")] }, focus: "shown" },
      ],
    },
    {
      title: "Mallory runs [deposit()] first",
      caption: "Her transaction lands ahead of Bob's. She deposits 1 ACME into the empty pool.",
      actions: [
        { type: "show", ids: ["mallory", "malloryAcme"], lines: { mallory: [sol("1 SOL")], malloryAcme: [balance("1,001 ACME")] }, focus: "shown" },
        { type: "call", handler: "deposit()", focus: ["mallory", "malloryAcme", "program", "pool", "vault", "shareMint"] },
        { type: "create", id: "malloryShares", lines: [balance("0 shares")] },
        transfer("malloryAcme", "1,000 ACME", "vault", "1 ACME", {
          id: "attackIn", d: across(A.malloryAcme, LANE.mallory, vault),
          coinNear: { x: 765, y: CORRIDOR }, label: ["deposit()", "1 ACME"], labelAt: below,
        }),
      ],
    },
    {
      title: "Mallory gets 1 [share]",
      caption: "An empty pool gives one share per ACME. Mallory owns every share in the pool, so anything that raises its price is all hers.",
      actions: [
        transfer("shareMint", "1 share", "malloryShares", "1 share", {
          id: "attackMint", d: back(shareMint, LANE.mallory, A.malloryShares),
          coinNear: { x: 765, y: CORRIDOR }, label: ["1 share"], labelAt: below,
        }),
        price("1.00 ACME"),
      ],
    },
    {
      title: "Mallory sends 1,000 ACME [straight to the vault]",
      caption:
        "No shares are minted. 1,001 ACME ÷ 1 share: one share is now worth 1,001 ACME. None of it goes to anyone " +
        "else, because nobody else owns a share.",
      actions: [
        { type: "call", handler: null, focus: ["mallory", "malloryAcme", "malloryShares", "bob", "bobAcme", "pool", "vault", "shareMint"] },
        transfer("malloryAcme", "0 ACME", "vault", "1,001 ACME", {
          id: "attackDonation", d: across(A.malloryAcme, LANE.mallory, vault),
          coinNear: { x: 765, y: CORRIDOR }, label: ["transfer", "1,000 ACME"], labelAt: below,
        }),
        price("1,001 ACME"),
      ],
    },
    {
      title: "Bob's [deposit()] lands",
      caption:
        "The pool prices first: 1,000 × 1 ÷ 1,001 = 0.999 shares, rounded down to 0. Then it takes his " +
        "1,000 ACME anyway. His share account is created, empty.",
      actions: [
        { type: "call", handler: "deposit()", focus: ["bob", "bobAcme", "program", "pool", "vault", "shareMint"] },
        { type: "create", id: "bobShares", lines: [balance("0 shares")] },
        transfer("bobAcme", "0 ACME", "vault", "2,001 ACME", {
          id: "victimIn", d: across(A.bobAcme, LANE.bob, vault),
          coinNear: { x: 640, y: CORRIDOR }, label: ["deposit()", "1,000 ACME"], labelAt: below,
        }),
        price("2,001 ACME"),
      ],
    },
    {
      title: "Bob gets [0 shares]",
      caption:
        "The pool mints Bob nothing, and his transaction succeeds. The vault holds 2,001 ACME against one share, " +
        "and that share is Mallory's.",
      actions: [
        { type: "call", handler: "deposit()", focus: ["bob", "bobShares", "program", "pool", "vault", "shareMint"] },
        { type: "set", changes: [{ id: "bobShares", value: "0 shares" }, { id: "shareMint", key: "supply", value: "1 share" }] },
      ],
    },
    {
      title: "Mallory runs [withdraw()]",
      caption: "Her one share is burned first, so the supply drops to zero.",
      actions: [
        { type: "call", handler: "withdraw()", focus: ["mallory", "malloryAcme", "malloryShares", "program", "pool", "vault", "shareMint"] },
        transfer("malloryShares", "0 shares", "shareMint", "0 shares", {
          id: "burn", d: across(A.malloryShares, LANE.mallory, shareMint),
          coinNear: { x: 765, y: CORRIDOR }, label: ["burn 1 share"], labelAt: below,
        }),
      ],
    },
    {
      title: "Mallory receives [2,001 ACME]",
      caption:
        "A share is a claim on everything in the vault, and hers was the only one. She put in 1,001 ACME and " +
        "took out 2,001: all of Bob's deposit.",
      actions: [
        transfer("vault", "0 ACME", "malloryAcme", "2,001 ACME", {
          id: "payout", d: back(vault, LANE.mallory, A.malloryAcme),
          coinNear: { x: 765, y: CORRIDOR }, label: ["2,001 ACME"], labelAt: below,
        }),
        price("none"),
      ],
    },
  ];

  window.DONATION_SCENE = {
    title: "Donation Attack",
    canvas: { width: WIDTH, height: HEIGHT },
    curve,
    network: { text: "Solana Devnet", x: WIDTH - 12, y: curve.yAt(1000) - 12 },
    caption: { x: 16, y: 532, w: 540, h: 92, fontSize: 13 },
    hold: 3000,
    program: "program",
    order: Object.keys(accounts),
    accounts,
    steps,
  };
})();
