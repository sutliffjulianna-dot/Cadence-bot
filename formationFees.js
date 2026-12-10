// State formation (new LLC) facts, each one read from the state's own site. A state that is not listed here
// is still offered (we confirm the exact fee with the member before filing), but no fee is shown for it.
// Keep `checked` and `source` honest: only add a state after reading its official fee page.
module.exports = {
  georgia: {
    llcFee: "$100 online ($110 by mail)",
    registeredAgent: "Georgia requires a registered agent with a street address in Georgia.",
    checked: "2026-12-09",
    source: "https://sos.ga.gov/sites/default/files/forms/Filing%20Procedure%20-%20Limited%20Liability%20Company_0.pdf",
  },
};
