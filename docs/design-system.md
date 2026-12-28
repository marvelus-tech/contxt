# CNTXT design system

CNTXT is a context companion for spoken settings. The interface stays quiet so the transcript, insight cards, and sources can carry the page.

## Principles

- Content is the visual centerpiece. Chrome is precise, mostly neutral, and aligned to one grid.
- Color comes from real imagery and one saturated blue. Blue is reserved for primary actions and the current state.
- Depth and layering replace heavy borders. White surfaces sit on a warm off-white canvas with soft shadows.
- Light theme only. Dark text on light surfaces, with contrast that stays readable at small sizes.
- One modern sans for UI and headlines. Large headlines use tight tracking and medium weight. Small labels are for metadata only.

## Grid and spacing

- Desktop content sits on a 12-column grid, about 1280px wide, with 24px side margins.
- Mobile uses 4 columns and 16px side margins.
- Header, page content, and footer share the same container edges.
- Spacing follows an 8px rhythm: 8, 16, 24, 32, 48.

## Color

| Token | Role |
| --- | --- |
| Canvas `#F6F4EF` | Page background |
| Surface `#FFFFFF` | Cards, menus, insight frames |
| Ink `#161513` | Primary text |
| Muted `#5C5852` | Secondary text |
| Accent `#1D4ED8` | Primary buttons and active navigation |
| Tint `#EEF3FB` | Quiet contrast sections |
| Record `#B42318` | Live recording only |

Supporting colors stay secondary: source chips, speech quotes, and status. They do not compete with the primary blue.

## Typography

- Family: Inter for headlines, UI, and body.
- Headlines: weight 500, tracking about `-0.04em` to `-0.055em`.
- Body: 16px, comfortable line height, muted when secondary.
- Metadata: 12 to 13px labels above the object they describe, such as a timestamp or source.
- Monospace uppercase is not used for navigation, titles, or controls.

## Components

### Header

Quiet shared bar: CNTXT mark on the left, text navigation with a blue active state, one primary action, and an account menu that contains sign out. Mobile uses a menu button and a full-width panel.

### Footer

Landing pages use a structured footer aligned to the grid: brand, product, help, and account. App pages use a compact readable footer on the same edges. The footer sits at the bottom of short pages. It hides during live recording and presentation.

### Buttons

- Primary: solid blue, white label.
- Secondary: white surface, quiet edge.
- Tonal: pale blue fill for supporting actions.
- Icon buttons: 44px targets with accessible names. Previous and next use arrows.

### Insight card

The current insight is the largest object. Source imagery sits in a thin white inner frame with rounded corners. Speaker, time, and source attach to the card as small metadata. Adjacent transcript stays calmer and narrower.

### View switcher

A segmented control with small line icons and labels. The selected item sits on a white pill over a soft gray track.

### Session cards

Saved sessions show a stacked preview, title, and updated time. Cards and list are two views of the same library.

### Dotted canvas

Insight areas use a subtle dotted field that fades at the edges. The dots stay behind the cards and never reduce text contrast.

## Landing composition

The landing hero is a spacious lockup: a heavy CNTXT wordmark, thin tall parentheses, and one large cycling collage. Each example starts with a spoken question, then a photograph or chart, a fact, and a source assemble on the print. One primary action sits under the lockup. Lower sections use numbered editorial markers, stacked photo prints, a highlighted list of spoken settings, and a team photograph with assembling context cards. No invented customer logos or testimonials.

## Copy

Sentence case. Short and specific. No em dashes or en dashes. CNTXT is a general-purpose companion for spoken settings.
