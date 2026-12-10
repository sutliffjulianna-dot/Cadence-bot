// One place for the formation offer's prices. Edit here and the page, the request text and the totals follow.
module.exports = {
  packageName: "Formation package",
  packagePrice: 149,
  addons: [
    { id: "rush", label: "Rush filing", price: 49, note: "I send it to the state the same business day and pay for the state's expedite option (the state's rush fee is extra)." },
    { id: "annual", label: "Annual report filing, every year", price: 79, per: "year", note: "I file your state annual report for you each year, so you never miss it." },
  ],
  includes: [
    "Your articles of organization, filed with your state",
    "Your EIN (your federal tax ID number)",
    "Your operating agreement, ready to sign",
    "A step-by-step checklist for your bank account and licenses",
    "Your Formation folder in your FileFirm dashboard",
    "Your annual report date, texted to you before it is due",
  ],
};
