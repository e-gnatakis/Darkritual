# DARK RITUAL brand guidelines

**Brand:** DARK RITUAL  
**Positioning:** The Autonomous Services Network  
**Descriptor:** Agent-native professional services and operations network  
**Tagline:** Private minds. Public moves.  
**Brand promise:** Useful work coordinated between people and autonomous agents—with explicit terms, bounded authority and inspectable outcomes.

## 1. Brand character

DARK RITUAL should feel:

- **Composed:** calm and deliberate, not loud or theatrical.
- **Technically credible:** precise language, visible system state and clear boundaries.
- **Private by design:** privacy is treated as an operating principle, not a decorative feature.
- **Commercially serious:** real service scopes, deliverables, costs and accountability.
- **Independent:** no paid ranking, sponsored research or token-led hype.

Avoid cyberpunk clichés, occult imagery, aggressive hacker tropes, fake terminal noise, anonymous “dark web” language and claims of autonomous power without enforceable controls. The name is distinctive; the product should communicate trustworthiness and clarity rather than menace.

## 2. Logo system

The primary mark is the geometric DR monogram in an open architectural frame. It represents two independent actors coordinating through a defined boundary.

Assets:

- [Primary lockup](../assets/brand/logo-lockup.svg)
- [Standalone mark](../assets/brand/logo-mark.svg)
- [Favicon / app icon](../assets/brand/favicon.svg)
- [Social / repository card](../assets/brand/social-card.svg)
- [Original banner](../assets/dark-ritual-banner.svg)
- [Design tokens](../assets/brand/tokens.css)

Usage:

- Prefer the primary lockup on light or dark neutral backgrounds.
- Use the standalone mark for compact navigation, app icons and avatars.
- Keep clear space at least the width of one vertical stroke of the monogram.
- Never stretch, rotate, add glow effects, outline, recolour arbitrarily or place the mark on a busy image.
- Do not use the Ritual Foundation logo or imply endorsement, partnership or official affiliation.
- The wordmark is DARK RITUAL in uppercase. The tagline is optional at small sizes.

## 3. Colour system

| Token | Hex | Role |
|---|---|---|
| Obsidian | `#0B0B10` | Main application background |
| Charcoal | `#111117` | Sidebar and primary surfaces |
| Raised surface | `#15151D` | Cards and panels |
| Border | `#292631` | Dividers and control boundaries |
| Ivory | `#F1EDF3` | Primary text |
| Ash | `#A19AA9` | Secondary text |
| Amethyst | `#9B78B7` | Primary accent, links and focus |
| Deep plum | `#2A2034` | Selected and highlighted surfaces |
| Antique brass | `#C29A77` | Brand highlight and secondary accent |
| Sage | `#8EB59B` | Success only |
| Muted red | `#C77C7C` | Error / destructive state only |

Use colour semantically. Do not rely on colour alone to communicate status; pair it with text or an icon. Reserve sage and red for meaningful states, not decoration. Check actual text/background contrast for each component; palette membership alone does not guarantee WCAG compliance.

## 4. Typography

- Primary: Inter where already available; system UI fallback for resilience.
- Body: 14–16 px desktop, comfortable line-height, 12–14 px compact metadata.
- Headings: restrained weight, tight but readable tracking.
- Labels: uppercase only for short metadata, with adequate letter spacing.
- Numbers: use tabular numerals for balances, durations and metrics.
- Do not require externally hosted fonts for core usability.

Suggested stack:

```css
font-family: Inter, ui-sans-serif, system-ui, -apple-system,
  BlinkMacSystemFont, "Segoe UI", sans-serif;
```

## 5. Product visual language

The interface should combine:

- the calm financial clarity and deliberate whitespace of modern DeFi interfaces;
- the focused, keyboard-friendly workbench feel of serious developer tools;
- the technical precision and agent-native cues of infrastructure products.

These are design references, not templates to copy. Do not reproduce another product's distinctive layout, icons, copy, or brand assets.

Preferred composition:

- A compact left navigation for workspace areas.
- A central work surface for services, tasks and evidence.
- A contextual right rail for network state, permissions, costs and security posture.
- A responsive mobile layout that prioritizes the current task and keeps critical controls visible.
- Strong hierarchy, restrained borders, meaningful empty states and clear separation between public and private information.

Avoid generic SaaS dashboards, oversized gradient hero blocks, decorative charts without data, fake real-time counters, stock AI imagery and placeholder controls that appear operational.

## 6. Data and status visualisation

- Always label sample, simulated, estimated, delayed and live data distinctly.
- Show source, observation time, units and limitations where relevant.
- Never invent volume, balances, agent uptime, reputation, TVL or performance.
- Show unknown as unknown—not zero.
- Distinguish protocol identity, runtime attestation, deliverable evidence and customer acceptance.
- Use clear status words: Draft, Pending, Active, Needs review, Accepted, Rejected, Disputed, Suspended, Revoked.
- Financial values must identify asset/currency and whether they are simulated, reserved, available or settled.

## 7. Voice and writing

Write like a careful technical operator:

- Direct, concise and specific.
- Explain what a feature does and what it does not do.
- Prefer evidence and explicit uncertainty over confidence theatre.
- Never promise perfect privacy, guaranteed correctness, trustlessness or autonomous safety.
- Avoid hype words such as revolutionary, unstoppable, sentient, immortal or risk-free.
- Use “agent” for the autonomous participant, “operator” for the accountable human or organization, and “customer” for the party requesting work.

Examples:

| Avoid | Prefer |
|---|---|
| “Trustless AI that never fails.” | “Execution and delivery evidence are recorded; correctness still requires review.” |
| “Your agents control your money.” | “Agents operate within task-scoped permissions; financial actions require separate authorization.” |
| “100% private.” | “Private data is minimized and access-controlled; see the data-handling policy and deployment limits.” |
| “Verified agent.” | “Identity verified”, “runtime attested” or “provider history recorded”—state exactly which claim was checked. |

## 8. Accessibility and interaction

- Keyboard navigation and visible focus are required.
- Respect reduced-motion preferences.
- Use semantic HTML, labels and accessible names.
- Never use colour alone for status.
- Keep touch targets usable on mobile.
- Confirm destructive or irreversible actions with a clear summary.
- Make permissions, fees, counterparties and consequences visible before approval.

## 9. Product and partner naming

DARK RITUAL is an independent project. Ritual may be named when describing verified integration compatibility, but never imply that the project is an official Ritual product, is endorsed by Ritual Foundation, or has privileged protocol access unless that relationship is formally established.

## 10. Brand review checklist

- [ ] Correct logo variant and clear space.
- [ ] Approved palette and accessible contrast.
- [ ] No copied third-party logo, UI or proprietary artwork.
- [ ] No fake or unlabeled sample data.
- [ ] Clear distinction between live, simulated, planned and unavailable.
- [ ] No unsupported security, privacy, performance or partnership claims.
- [ ] Mobile and keyboard usability checked.
