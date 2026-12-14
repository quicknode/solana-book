// The Donation Attack talk: the slides around the scene's diagram steps.
// Diagram runs name the scene steps they show, by index, and together they
// show every step once, in order.

(function () {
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
              "Users interact with Solana by making transactions containing many instructions",
              "Solana programs have instruction handler functions",
              "Programs save data in PDAs with seeds",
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
      {
        type: "numbered",
        heading: "A [pool] issues shares",
        sub: "The same idea as a fund, a lending reserve, or a liquidity pool",
        cards: [
          { name: "Depositors put tokens in", text: "and get shares: each depositor's slice of everything the pool holds" },
          { name: "Share price = tokens ÷ shares", text: "everything the pool holds, divided by the shares that exist" },
          { name: "Shares are rounded down", text: "a deposit gets whole shares, never a fraction, so the pool never gives away more than it took" },
        ],
      },
      {
        type: "statement",
        heading: "Now let's build it on [Solana]",
        sub: "Every account, every handler, and every token that moves",
      },

      // Part 1: Alice opens the pool, Alice and Bob deposit, the pool earns.
      { type: "diagram", from: 0, to: 9 },
      {
        type: "allocation",
        heading: "Alice and Bob [own] the pool",
        sub: "1,100 ACME in the vault, 1,000 shares at 1.10 ACME each",
        parts: [
          { tone: "mint", name: "Alice", text: "100 shares: 110 ACME", value: 110 },
          { tone: "lavender", name: "Bob", text: "900 shares: 990 ACME", value: 990 },
        ],
      },

      // Part 2: Mallory's donation.
      {
        type: "statement",
        heading: "What if somebody sends ACME [straight to the vault]?",
      },
      { type: "diagram", from: 10, to: 12 },
      {
        type: "allocation",
        // Hold the donation long enough to read before it drains into the shares.
        delay: 2200,
        heading: "The donation is shared with [everyone]",
        sub: "Who the vault's 4,400 ACME belongs to. Mallory owns half the shares, so half her 2,200 ACME donation is now Alice's and Bob's",
        parts: [
          // Each holder's shares at 1.10 ACME before, and at 2.20 ACME after.
          { tone: "mint", name: "Bob", fromText: "900 shares: 990 ACME", text: "900 shares: 1,980 ACME", value: 1980, from: 990 },
          { tone: "white", name: "Alice", fromText: "100 shares: 110 ACME", text: "100 shares: 220 ACME", value: 220, from: 110, callout: true },
          { tone: "lavender", name: "Mallory", fromText: "1,000 shares: 1,100 ACME", text: "1,000 shares: 2,200 ACME", value: 2200, from: 1100 },
          { tone: "white", name: "The donation", text: "2,200 ACME", value: 0, from: 2200 },
        ],
      },
      {
        type: "numbered",
        heading: "Mallory is down [1,100 ACME]",
        sub: "She put in 3,300 ACME and holds 2,200 ACME of shares. To profit, she needs two things",
        cards: [
          { name: "All of the shares", text: "so none of her donation goes to anyone else" },
          { name: "Something that pays out unevenly", text: "once the price is higher. Rounding down to whole shares is one" },
        ],
      },

      // Part 3: the attack, from an empty pool.
      {
        type: "statement",
        heading: "Start again: Mallory attacks an [empty pool]",
      },
      { type: "diagram", from: 13, to: 21 },
      {
        type: "allocation",
        delay: 2200,
        heading: "Bob's deposit becomes [Mallory's]",
        sub: "Before and after Bob's deposit lands. Rounded down to 0 shares, his 1,000 ACME belongs to the only share there is",
        parts: [
          { tone: "lavender", name: "Mallory", fromText: "1 share: 1,001 ACME", text: "1 share: 2,001 ACME", value: 2001, from: 1001 },
          { tone: "mint", name: "Bob's deposit", text: "1,000 ACME", value: 0, from: 1000 },
        ],
      },
      {
        type: "numbered",
        heading: "Why it [worked]",
        cards: [
          { name: "The pool reads its own balance", text: "so ACME sent straight to the vault raises the share price as if the pool had earned it" },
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
