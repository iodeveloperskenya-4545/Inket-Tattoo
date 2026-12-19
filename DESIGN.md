# Inket Tattoo Studio — design system

**Direction: antique ink atelier.** The visual language pairs warm skin-toned paper, deep black ink and restrained antique gold. Tattoo photography and the studio mark should lead; interface decoration should stay quiet and purposeful.

## Typography

- **Display:** Bebas Neue (400) for section headings, hero headlines, the wordmark and selected editorial figures.
- **Body and interface:** DM Sans (400, 500, 600, 700) for paragraphs, navigation, labels, controls, buttons, helper text and data.
- Do not simulate bold weights for Bebas Neue. It is a single-weight display face; use DM Sans when stronger emphasis is needed.
- Display text should be concise and sentence case except for the brand wordmark and the hero headline.
- Fonts are requested from Google Fonts only when the visitor has not selected “Essential only”. Fallbacks remain usable: Impact/Arial Narrow for display and the system sans-serif stack for body text.

## Colour

| Primitive | Value | Use |
|---|---|---|
| Skin 50 | `#F7F3E9` | Cards and elevated surfaces |
| Skin 200 | `#F2EBDD` | Light page background |
| Skin 400 | `#D8CFBC` | Light borders |
| Ink 950 | `#0B0B0B` | Deep black and dark background |
| Ink 900 / 800 | `#242321` | Dark surfaces and primary text |
| Ink 700 | `#3C3933` | Secondary dark ink |
| Antique gold | `#A98A4D` | Primary accent, active states and focus |
| Pale gold | `#D9C79E` | Dark-theme accent and supporting text |
| Jade 700 / 400 | `#196B45` / `#47C689` | Confirmed/success states |

## Semantic theme

| Token | Light theme | Dark theme |
|---|---|---|
| `--bg` | Warm parchment `#F2EBDD` | Near-black `#0B0B0B` |
| `--bg-elev` | `#F7F3E9` | `#171614` |
| `--card` | `#F7F3E9` | `#242321` |
| `--ink` | `#242321` | `#F7F3E9` |
| `--mute` | `#625C52` | `#D9C79E` |
| `--line` | `#D8CFBC` | `#514735` |
| `--acc` | `#A98A4D` | `#A98A4D` |
| `--ok` | `#196B45` | `#52D699` |

Use gold as an accent, not as a large area of body text. Preserve clear text contrast in both themes. Success, pending and declined booking states must remain visually distinct and must not rely on colour alone.

## Type scale

| Token | Size | Use |
|---|---|---|
| `--t-xs` | 13px | Metadata and compact helper text |
| `--t-sm` | 15px | Secondary interface text |
| `--t-md` | 16–17px | Default body text |
| `--t-lg` | 20px | Lead copy and selected summaries |
| `--t-xl` | 22–28px | Card headings |
| `--t-2xl` | 30–50px | Section headings |
| `--t-hero` | 36–96px | Hero headline |

## Spacing and shape

- Use the existing 4px spacing rhythm: 4, 8, 12, 16, 24, 32 and 48px, with responsive section spacing up to 72px.
- Keep primary content readable and centred; allow full-bleed photography where it improves the editorial composition.
- Small controls use an 8px radius; cards and panels use 14px; pills are reserved for compact actions, filters and status controls.
- Use borders and surface contrast for structure. Shadows should communicate elevation only on overlays and floating surfaces.

## Interaction and accessibility

- Primary actions use antique gold with high-contrast text. Secondary actions use a transparent surface and a visible border.
- Inputs use DM Sans, a minimum 16px font size, a persistent visible label and a clear focus state.
- Keyboard focus must be visible. Interactive controls should have comfortable touch targets on mobile.
- Disabled controls must look and behave disabled; loading states must prevent duplicate submissions.
- Respect `prefers-reduced-motion`. Animation should never be required to understand status or complete a task.
- Keep forms short, group related fields, explain validation beside the field and preserve entered values after recoverable errors.
- The client portal and studio console use the same typography, colour and spacing rules as the public site, while retaining task-specific layouts.

## Product experience

- Public pages prioritise tattoo work, styles, size guidance, studio information and a clear booking path.
- Registration and login remain email-first, with verification and login OTP clearly distinguished.
- The client portal prioritises upcoming bookings, change requests and the next action the client needs to take.
- The studio console prioritises pending work, booking status and clear approve/update/decline actions.
- Booking and authentication feedback should be specific, calm and actionable.
- The site does not collect a payment during booking; any deposit guidance must make that clear.

## Maintenance

Treat this file and the CSS custom properties in `index.html` as a single design-system contract. Update both together when typography, colours, spacing or component rules change.
