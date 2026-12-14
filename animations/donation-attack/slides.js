// The Donation Attack talk, in slides alone: bar charts of balances, shares
// and the share price. It tells the empty-pool attack from Chapter 9, The
// Adversary, on a made-up token, ACME, as one attack from start to finish:
// Bob sends the first deposit into an empty pool, 1,000 ACME; while it waits,
// Mallory lands 1 ACME ahead of it and sends 1,000 ACME straight to the vault,
// and Bob's deposit rounds down to 0 shares.
//
// Shares are whole numbers: a deposit's shares are rounded down to a whole
// share. Every other number follows from 1 ACME, 1,000 ACME and 1,000 ACME.

(function () {
  // One scale for every slide, so a bar on one slide can be compared with
  // the same bar on the next.
  const MAX = 2600;

  window.DONATION_DECK = {
    series: "Quicknode Solana Finance",
    assets: "../assets/",
    slides: [
      { type: "title", lines: ["How a", "[donation attack]", "steals a deposit"] },
      {
        type: "columns",
        columns: [
          {
            heading: "What you should {know}",
            sub: "Before you start",
            items: [
              "Anyone can send tokens to any account",
              "Transactions waiting to land can be seen, and others can land first",
            ],
          },
          {
            heading: "What you'll {learn}",
            sub: "From The Adversary chapter",
            items: [
              "How a pool prices its shares",
              "Why sending tokens straight to a pool raises its share price",
              "How an attacker turns that into somebody else's deposit",
            ],
          },
        ],
      },

      // ---- How a pool prices its shares, before any attack.
      {
        type: "numbered",
        heading: "A [pool] issues shares",
        sub: "ACME is a made-up token. The same idea runs a fund, a lending reserve, or a liquidity pool",
        cards: [
          { name: "Depositors put ACME in", text: "and get shares: each depositor's slice of everything the pool holds" },
          { name: "Share price = ACME ÷ shares", text: "the ACME in the pool's vault, divided by the shares that exist" },
          { name: "Shares are rounded down", text: "an empty pool gives one share per ACME. After that, a deposit gets deposit × shares ÷ ACME, rounded down to a whole share" },
        ],
      },
      // ---- Bob acts first.
      {
        type: "bars",
        heading: "Step 1: Bob [sends] the first deposit",
        sub: "A new pool is empty. Bob sends a transaction to deposit 1,000 ACME, and expects 1,000 shares back. It waits to land",
        unit: "ACME",
        max: MAX,
        rows: [
          { name: "Bob's ACME", tone: "mint", value: 1000 },
          { name: "ACME in the pool", tone: "white", value: 0 },
          { name: "Shares that exist", tone: "lavender", value: 0, unit: "" },
        ],
      },
      {
        type: "statement",
        heading: "Mallory sees Bob's transaction [waiting]",
        sub: "Transactions waiting to land can be seen, and others can land first. Mallory sends two of her own, to land ahead of Bob's",
      },

      // ---- The attack.
      {
        type: "bars",
        heading: "Step 2: Mallory [deposits] 1 ACME first",
        sub: "Her first transaction lands ahead of Bob's. The pool is still empty, so it gives her 1 share for her 1 ACME",
        unit: "ACME",
        max: MAX,
        rows: [
          { name: "Mallory's ACME", tone: "lavender", from: 1001, value: 1000 },
          { name: "ACME in the pool", tone: "white", from: 0, value: 1 },
          { name: "Shares that exist", text: "all of them Mallory's", tone: "lavender", from: 0, value: 1, unit: "" },
          { name: "Price of one share", text: "ACME in the pool ÷ shares", tone: "mint", value: 1 },
        ],
      },
      {
        type: "bars",
        heading: "Step 3: Mallory sends 1,000 ACME [straight to the vault]",
        sub: "A plain token transfer, not a deposit, so the pool mints no shares. Its ACME goes up and its shares don't: 1,001 ÷ 1 = 1,001 ACME a share",
        unit: "ACME",
        max: MAX,
        rows: [
          { name: "Mallory's ACME", tone: "lavender", from: 1000, value: 0 },
          { name: "ACME in the pool", tone: "white", from: 1, value: 1001 },
          { name: "Shares that exist", text: "all of them Mallory's", tone: "lavender", value: 1, unit: "" },
          { name: "Price of one share", text: "ACME in the pool ÷ shares", tone: "mint", from: 1, value: 1001 },
        ],
      },
      {
        type: "statement",
        heading: "Mallory owns every share, so the price rise is [all hers]",
        sub: "Her one share is a claim on all 1,001 ACME in the pool",
      },
      {
        type: "bars",
        heading: "Step 4: Bob's deposit lands and gets [0 shares]",
        sub: "1,000 × 1 ÷ 1,001 = 0.999 shares, rounded down to 0. The pool takes his 1,000 ACME anyway, and his transaction succeeds",
        unit: "ACME",
        max: MAX,
        rows: [
          { name: "Bob's ACME", tone: "mint", from: 1000, value: 0 },
          { name: "ACME in the pool", tone: "white", from: 1001, value: 2001 },
          { name: "Shares that exist", text: "still only Mallory's one", tone: "lavender", value: 1, unit: "" },
          { name: "Price of one share", text: "ACME in the pool ÷ shares", tone: "mint", from: 1001, value: 2001 },
        ],
      },
      {
        type: "bars",
        heading: "Step 5: Mallory [withdraws] her one share",
        sub: "One share is a claim on everything in the pool: all 2,001 ACME",
        unit: "ACME",
        max: MAX,
        rows: [
          { name: "Mallory's ACME", tone: "lavender", from: 0, value: 2001 },
          { name: "ACME in the pool", tone: "white", from: 2001, value: 0 },
          { name: "Shares that exist", tone: "lavender", from: 1, value: 0, unit: "" },
        ],
      },
      {
        type: "cards",
        tone: "light",
        tag: "Where everyone ended up",
        cards: [
          { tone: "lavender", name: "Mallory", text: "Put in 1,001 ACME and took out 2,001: Bob's 1,000 ACME" },
          { tone: "mint", name: "Bob", text: "Deposited 1,000 ACME and got nothing for it" },
        ],
      },

      // ---- Why, and the defenses.
      {
        type: "numbered",
        heading: "Why it [worked]",
        cards: [
          { name: "The pool reads its own balance", text: "so ACME sent straight to the vault raised the share price as if the pool had earned it" },
          { name: "Mallory owned every share", text: "so the whole price rise was hers" },
          { name: "Deposits round down", text: "once one share cost more than Bob's whole deposit, he got nothing" },
        ],
      },
      {
        type: "numbered",
        heading: "How to [stop] it",
        sub: "Chapter 9, The Adversary. A pool needs at least one, chosen on purpose",
        cards: [
          { name: "Ignore donations", text: "price shares from what the pool records itself, not from its vault's balance" },
          { name: "Lock some shares", text: "the first deposit mints shares nobody owns, so the supply never starts tiny" },
          { name: "Add virtual shares", text: "and virtual value to the formula, so most of a donation goes to shares nobody can withdraw" },
          { name: "Require a large first deposit", text: "so rounding a deposit to nothing would cost far more than it pays" },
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
