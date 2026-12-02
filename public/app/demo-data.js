// DEMONSTRATION DATA ONLY.
// Every name, number, address and document below is invented so the design can
// be reviewed. None of it comes from a member record, a bank, or Stripe.
// The UI labels anything built from this file as "Demo data".

window.FF_DEMO = {
  build(now, planKey) {
    const day = 86400000;
    const at = (offsetDays, hour = 9, min = 0) => {
      const d = new Date(now.getTime() + offsetDays * day);
      d.setHours(hour, min, 0, 0);
      return d;
    };

    const docs = [
      ["Operating agreement (signed)",        "records",    -540, "Upload"],
      ["Certificate of organization",         "records",    -540, "Upload"],
      ["EIN confirmation letter",             "records",    -530, "Texted photo"],
      ["Office supply order — Paperworks",    "receipts",   -2,   "Texted photo"],
      ["Software subscription — Invoicely",   "receipts",   -5,   "Email"],
      ["Client lunch — Corner Table",         "receipts",   -9,   "Texted photo"],
      ["Printer ink — Office Depot",          "receipts",   -14,  "Texted photo"],
      ["Mileage log — October",               "receipts",   -20,  "Upload"],
      ["Estimated tax payment confirmation",  "taxes",      -75,  "Email"],
      ["2025 federal return (copy)",          "taxes",      -230, "Upload"],
      ["Sales tax permit",                    "taxes",      -400, "Texted photo"],
      ["Annual report receipt (prior year)",  "compliance", -330, "Email"],
      ["Registered agent agreement",          "compliance", -540, "Upload"],
      ["Business license renewal notice",     "compliance", -60,  "Texted photo"],
      ["Studio lease agreement",              "contracts",  -300, "Upload"],
      ["Client services agreement — template","contracts",  -150, "Upload"],
      ["General liability policy",            "insurance",  -180, "Email"],
      ["Policy renewal reminder",             "insurance",  -22,  "Texted photo"],
      ["State revenue department notice",     "mail",       -6,   "Texted photo"],
      ["Bank statement notice",               "mail",       -11,  "Texted photo"],
      ["Insurance premium notice",            "mail",       -22,  "Texted photo"],
    ].map(([title, cat, off, source], i) => ({
      id: "d" + i, title, cat, date: at(off), source,
    }));

    const accounts = [{ name: "Demo Checking", mask: "0000", note: "Invented account" }];
    if (planKey === "pro") accounts.push({ name: "Demo Savings", mask: "1111", note: "Invented account" });

    return {
      user: { firstName: "Alex" },
      business: {
        name: "Maple & Main Studio LLC",
        entity: "Limited liability company",
        state: "Georgia",
        formed: at(-540),
        ein: "Last four: ••••",
        agent: "Demo Registered Agent Services",
        addresses: [
          { kind: "Principal office", text: "123 Example Street, Suite 4, Anytown, GA 30000" },
          { kind: "Mailing address",  text: "PO Box 000, Anytown, GA 30000" },
        ],
        contacts: [
          { role: "Owner",       name: "Alex Example",     detail: "Reachable by text" },
          { role: "Accountant",  name: "Sample CPA Group", detail: "Not yet connected" },
        ],
        history: [
          { date: at(-540), text: "Formed in Georgia" },
          { date: at(-530), text: "EIN issued" },
          { date: at(-400), text: "Sales tax permit added to the file" },
          { date: at(-330), text: "Annual report filed" },
        ],
      },
      attention: [
        { level: "Needs you", text: "Your Georgia annual report is due soon. Cadence has the details ready — reply DONE once you've filed it.", due: at(18) },
        { level: "Heads up",  text: "A receipt from Corner Table has no category yet. Cadence will ask you one quick question about it.", due: null },
      ],
      docs,
      overview: {
        income: 12480, expenses: 7215, profit: 5265,
        receiptsMatched: 41, receiptsTotal: 50,
        reserveTarget: 1580, reserveSaved: 1420,
      },
      deadlines: [
        { id: "a", title: "Georgia annual report", due: at(18), kind: "Annual report",
          how: "Filed online with the Georgia Secretary of State. You'll need your control number and a card for the fee. Cadence can walk you through each field by text." },
        { id: "b", title: "Q4 estimated tax payment", due: at(41), kind: "Estimated tax",
          how: "Paid to the IRS online or by mail. Cadence shows the estimated amount from your tax reserve and reminds you 30, 7 and 1 day before." },
        { id: "c", title: "General liability policy renewal", due: at(63), kind: "Insurance renewal",
          how: "Your insurer sends a renewal notice by mail or email. Send it to Cadence and it will be filed with the policy." },
      ],
      completed: [
        { title: "Q3 estimated tax payment",   done: at(-75) },
        { title: "Business license renewal",   done: at(-60) },
        { title: "Georgia annual report (prior year)", done: at(-330) },
      ],
      accounts,
      transactions: [
        ["Invoicely",          -29.00,  true,  "Software",    -5],
        ["Paperworks",         -64.18,  true,  "Supplies",    -2],
        ["Client payment — A", 2400.00, null,  "Income",      -3],
        ["Corner Table",       -48.60,  false, "Meals",       -9],
        ["Office Depot",       -37.45,  true,  "Supplies",    -14],
        ["Client payment — B", 1850.00, null,  "Income",      -16],
        ["Studio rent",        -950.00, true,  "Rent",        -20],
        ["Mystery charge",     -22.00,  false, "Uncategorized", -21],
      ].map(([name, amount, receipt, category, off]) => ({ name, amount, receipt, category, date: at(off) })),
      recurring: [
        { name: "Invoicely",    amount: 29,  every: "monthly" },
        { name: "Studio rent",  amount: 950, every: "monthly" },
        { name: "Cloud storage", amount: 12, every: "monthly" },
      ],
      reports: ["Profit & loss — last month", "Spending by category", "Quarterly summary"],
      feed: [
        { stamp: "Filed by Cadence",  text: "Filed “Office supply order — Paperworks” under Receipts.", when: at(-2, 16, 41) },
        { stamp: "Filed by Cadence",  text: "Processed a receipt from Invoicely and matched it to a transaction.", when: at(-5, 9, 12) },
        { stamp: "Noted by Cadence",  text: "Identified a deadline: Georgia annual report.", when: at(-6, 11, 3) },
        { stamp: "Filed by Cadence",  text: "Filed “State revenue department notice” under Business Mail.", when: at(-6, 11, 2) },
        { stamp: "Noted by Cadence",  text: "Updated your registered agent on file.", when: at(-19, 14, 30) },
      ],
      thread: [
        { from: "cadence", text: "Your Georgia annual report is due in 18 days. Want me to walk you through it?", when: at(-1, 10, 5) },
        { from: "you",     text: "Yes please — what do I need?",                                                    when: at(-1, 10, 9) },
        { from: "cadence", text: "Your control number, the principal office address on file, and a card for the fee. I'll text each step one at a time.", when: at(-1, 10, 9) },
      ],
      usage: { submissions: 7, askQuestions: 3, mailExplanations: 1 },
    };
  },
};

// "Empty" is what a brand-new member with nothing filed would see.
window.FF_EMPTY = {
  user: { firstName: "there" },
  business: null,
  attention: [],
  docs: [],
  overview: null,
  deadlines: [],
  completed: [],
  accounts: [],
  transactions: [],
  recurring: [],
  reports: [],
  feed: [],
  thread: [],
  usage: null,
};
