// FileFirm customer dashboard — plans & entitlements.
// Everything the UI gates on lives here. Edit this file (or later, load it from
// the server) — nothing about pricing or limits is hardcoded in app.js.
//
// A limit/feature value of `true` / number = included.
// A string (e.g. "expanded") = included, but the exact amount is not defined yet.
// `false` / 0 = not included.

window.FF_CONFIG = {
  // Public contact number for Cadence. Replace once the A2P campaign is approved.
  CADENCE_PHONE: "(770) 343-3911",

  // Plan order matters: "lowest plan that includes a feature" is derived from it.
  PLAN_ORDER: ["free", "filefirm", "pro"],

  PLANS: {
    free: {
      name: "Free",
      price: { month: 0, year: 0 },
      stripePriceIds: { month: null, year: null }, // fill in when Stripe is configured
      blurb: "Your digital filing cabinet and basic deadline tracking.",
      limits: {
        businesses: 1,
        submissions: 10,        // receipt / document processing submissions per month
        askQuestions: 10,       // Ask Cadence questions per month
        mailExplanations: 2,    // business-mail explanations per month
        connectedAccounts: 0,
      },
      features: {
        basicDashboard: true,
        basicDeadlines: true,
        filingCabinet: true,
      },
      highlights: [
        "One business",
        "Basic dashboard",
        "Basic deadline tracking",
        "Digital filing cabinet",
        "10 receipt or document submissions / month",
        "10 Ask Cadence questions / month",
        "2 business-mail explanations / month",
      ],
    },

    filefirm: {
      name: "FileFirm",
      price: { month: 29, year: 290 },
      stripePriceIds: { month: null, year: null },
      blurb: "Cadence keeps your money and your paperwork lined up.",
      limits: {
        businesses: 1,
        submissions: 100,
        askQuestions: "expanded",
        mailExplanations: "expanded",
        connectedAccounts: 1,
      },
      features: {
        basicDashboard: true,
        basicDeadlines: true,
        filingCabinet: true,
        advancedReminders: true,
        connectedAccount: true,
        transactions: true,          // transaction list + income/expense totals
        transactionCategorization: true,
        receiptMatching: true,
        missingReceiptDetection: true,
        taxReserve: true,
        financialReports: true,
        accountantPackage: true,
      },
      highlights: [
        "One business",
        "100 document submissions / month",
        "Expanded Cadence access",
        "Advanced compliance reminders",
        "One connected financial account",
        "Transaction categorization",
        "Automatic receipt matching",
        "Missing receipt detection",
        "Estimated tax reserves",
        "Financial reports",
        "Accountant-ready records package",
      ],
    },

    pro: {
      name: "FileFirm Pro",
      price: { month: 59, year: 590 },
      stripePriceIds: { month: null, year: null },
      blurb: "More businesses, more accounts, more room.",
      limits: {
        businesses: 3,
        submissions: 500,
        askQuestions: "expanded",
        mailExplanations: "expanded",
        connectedAccounts: "multiple",
      },
      features: {
        basicDashboard: true,
        basicDeadlines: true,
        filingCabinet: true,
        advancedReminders: true,
        connectedAccount: true,
        transactions: true,
        transactionCategorization: true,
        receiptMatching: true,
        missingReceiptDetection: true,
        taxReserve: true,
        financialReports: true,
        accountantPackage: true,
        advancedReporting: true,
        prioritySupport: true,
        // Future: accountantAccess, permissionControls — not listed until built.
      },
      highlights: [
        "Up to three businesses",
        "500 document submissions / month",
        "Expanded Cadence usage",
        "Multiple connected financial accounts",
        "Advanced reporting",
        "Priority support",
        "Future: accountant access and permission controls",
      ],
    },
  },

  // Human-readable names for locked-feature notes.
  FEATURE_LABELS: {
    advancedReminders: "Advanced compliance reminders",
    connectedAccount: "A connected financial account",
    transactions: "Transactions and income & expense totals",
    transactionCategorization: "Transaction categorization",
    receiptMatching: "Automatic receipt matching",
    missingReceiptDetection: "Missing receipt detection",
    taxReserve: "Estimated tax reserve",
    financialReports: "Financial reports",
    accountantPackage: "Accountant-ready records package",
    advancedReporting: "Advanced reporting",
  },

  // These are NEVER gated by plan, including after a downgrade.
  ALWAYS_AVAILABLE: [
    "originalDocuments",
    "dataExport",
    "accountSecurity",
    "accountDeletion",
    "smsOptOut",
  ],

  FOLDERS: [
    { key: "home",      label: "Home" },
    { key: "firm",      label: "My Firm" },
    { key: "money",     label: "Money" },
    { key: "files",     label: "Files" },
    { key: "deadlines", label: "Deadlines" },
    { key: "cadence",   label: "Cadence" },
  ],

  CABINET: [
    { key: "records",    label: "Business Records" },
    { key: "receipts",   label: "Receipts" },
    { key: "taxes",      label: "Taxes" },
    { key: "compliance", label: "Compliance" },
    { key: "contracts",  label: "Contracts" },
    { key: "insurance",  label: "Insurance" },
    { key: "mail",       label: "Business Mail" },
  ],
};
