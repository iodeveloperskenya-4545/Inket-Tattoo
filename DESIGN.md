# Inket Tattoo Studio: design system

**Direction: ink on skin.** The page is the skin, the content is the ink, and one crimson is the needle. Two colours do the work; crimson appears only where something is alive: the logo drop, the primary action, the focus ring, the size dots.

*Not based on real-site comparison.* The UXKIN tools were not connected, so these decisions come from the brief, the existing site and the rules in the web-design-system skill. Browse real tattoo and studio sites at https://uxkin.com/web before locking them in.

## Color
Primitives are named once; pages only use the semantic tokens.

| Primitive | Value |
|---|---|
| skin-50 / 200 / 400 | #f8eee3 / #efd9c4 / #cdb39b |
| ink-950 / 900 / 800 / 700 | #0c0f1d / #141830 / #141a33 / #2a2f4d |
| crimson-600 / 400 | #a3142e / #ee5a70 |
| jade-700 / 400 | #1d6b45 / #3fa774 |

| Semantic token | Role | Light | Dark |
|---|---|---|---|
| `--bg` | page background | skin-200 | ink-950 |
| `--card` | cards, forms, inputs | skin-50 | ink-900 |
| `--ink` | body text, headings, logo ring | ink-800 | skin-200 |
| `--mute` | secondary text | #5b5463 | #a9a2b4 |
| `--line` | borders, dividers | skin-400 | ink-700 |
| `--acc` | primary buttons, links, logo drop, focus | crimson-600 | crimson-400 |
| `--accink` | text on `--acc` | #ffffff | ink-950 |
| `--ok` / `--okink` | confirmed status | jade-700 / #fff | jade-400 / ink-950 |

Measured contrast (WCAG): light ink on bg 12.6:1, on card 15.0:1; mute on bg 5.3:1, on card 6.3:1; crimson on bg 5.7:1, on card 6.8:1; button text 7.8:1; confirmed 6.5:1. Dark ink on bg 14.0:1, on card 12.8:1; mute on bg 7.7:1, on card 7.1:1; crimson on bg 5.7:1, on card 5.3:1; button text 5.7:1; confirmed 6.3:1. Target is 4.5:1 for text, 3:1 for large text.

Status: pending uses the neutral outline tag, confirmed uses `--ok`, declined uses `--mute`. There is no separate warning or error colour; errors use `--acc` plus a plain sentence.

## Typography
- **Display: Gloock** (one weight, 400) for headings, the wordmark, review quotes. Use it upright; it has no italic or bold.
- **Body: Karla** (400, 600) for everything else.
- Both load only after cookie consent; fallbacks are Bodoni 72/Georgia and system-ui.

| Token | Size | Use |
|---|---|---|
| `--t-xs` | 13px | tags, helper text |
| `--t-sm` | 15px | buttons |
| `--t-md` | 17px | body and hero intro (line height 1.6, max about 65 characters) |
| `--t-lg` | 20px | review quotes |
| `--t-xl` | 28px | card titles, rating summary |
| `--t-2xl` | 36 to 52px | section headings |
| `--t-hero` | 42 to 104px | hero headline |

Capitals are used for the welcome only: the hero headline and the sign-in welcome heading. The hero intro is sentence case for readability. Everything else is sentence case. Buttons are always sentence case.

## Spacing
4-based scale: `--s-1` 4, `--s-2` 8, `--s-3` 12, `--s-4` 16, `--s-5` 24, `--s-6` 32, `--s-7` 48, `--s-8` 72px. Section padding is `--s-8`; card and form padding is `--s-5`; grid gaps are `--s-4`. Content width is 1000px, left-aligned, with 5vw side padding.

## Shape and depth
Radii: `--r-sm` 8px (inputs), `--r-md` 14px (cards, rows, forms), `--r-pill` (buttons, slots, tabs, nav account pill). No shadows, except the cookie banner. Depth comes from the card colour against the page and a 1px `--line` border.

## Components
- **Primary button:** `--acc` fill, `--accink` text, pill, 13px/26px padding. Hover and focus: 2px `--acc` outline with 3px offset (focus-visible). Disabled: 45% opacity, not-allowed cursor.
- **Secondary button:** transparent, 1px `--line` border, `--ink` text. Small variant for inline actions.
- **Links:** `--acc`, no underline in navigation, underline on hover in body text.
- **Inputs:** `--card` fill, 1px `--line`, `--r-sm`, 16px text, visible label above.
- **Cards:** `--card`, 1px `--line`, `--r-md`, `--s-5` padding. Used for styles, sizes, reviews, policy sections, forms, bookings.
- **Size cards:** a crimson dot that grows with tattoo size (14, 30, 56, 88px). The dot is information, not decoration.
- **Time slots and tabs:** pills; selected uses `--acc`; taken slots are struck through and disabled.
- **Navigation:** sticky bar on `--bg` with the logo lockup left, links, and an account pill (shows first name once signed in). Studio link exists only for the owner.
- **Deposit notice:** a card above the booking form (and a line on My bookings) stating the deposit is at least 60% of the design price and that the studio will make contact by email or phone. No payment is taken on the site.
- **Cookie banner:** fixed card at the bottom, two equal choices, links to the privacy policy.
- **Footer:** mark, copyright line, privacy policy, cookie settings.

## Imagery and icons
- **Logo:** double ring, crimson ink drop pierced by a needle; wordmark INKET with Tattoo Studio beneath. Mark uses `--ink` and `--acc`, so it follows both themes.
- **Motion:** one moment only, the hand-drawn needle line under the hero headline, drawn once on load; off for reduced motion.
- **Icons:** none; text and the size dots carry the meaning.
- **Photos:** none yet; the Our work section holds dashed placeholder frames until real photos replace them. When you have them, use real work and real artists, with alt text, explicit sizes, lazy loading below the hero.

## Decisions left to you
1. Real flash and portfolio photos (the page has none and shows none).
2. Prices per size, and your real opening hours and slot times.
3. Studio contact details for the privacy policy.
4. Whether crimson stays the single accent or you want a second ink colour.
