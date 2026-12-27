/* Mailbox ad slots.
 * mode: "none"    — default. Renders nothing.
 * mode: "adsense" — set client to "ca-pub-..." and slot to the ad unit id.
 * mode: "sponsor" — native sponsor bar: title, description, ctaText, href.
 * mode: "adsterra" — Adsterra Banner 728x90 is embedded directly in #ad-slot in index.html; mail.js leaves it untouched.
 */
window.INFINIINBOX_ADS = {
  mode: "adsterra",
  adsense: {
    client: "",
    slot: ""
  },
  sponsor: {
    title: "",
    description: "",
    ctaText: "了解更多",
    href: ""
  }
};
