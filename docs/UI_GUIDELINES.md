# IndoThai SGHA — UI guidelines

How dashboard pages should look and be built. The visual reference is
`docs/prototype/sgha-redesign-tour-v2.html`; the code lives in
`frontend/src/assets/css/brand.css` and `frontend/src/components/EmployeePageChrome.js`.

## Palette

Use the CSS variables from `brand.css`, not raw hex values.

| Token | Value | Use |
|---|---|---|
| `--it-orange` | `#EE8A2D` | Primary actions, active tab, selection |
| `--it-orange-soft` | `#FEF2E6` | Active tab / selected row background |
| `--it-purple` | `#7B3F98` | Secondary (outlined) actions, links, related-link chips |
| `--it-purple-soft` | `#F4EAF9` | Inputs, hover on secondary actions |
| `--it-ink` / `--it-muted` | `#1C1A22` / `#6B6775` | Body text / secondary text |
| `--it-line` | `#E7E3EC` | Borders and dividers |
| `--it-head` | `#F5F3F8` | Table header background |
| `--it-bg` / `--it-panel` | `#F7F6F9` / `#FFFFFF` | Page background / cards and panels |

PrimeReact uses a generated theme (`src/assets/css/primereact-theme/theme.css`)
whose primary colour is IndoThai orange. Regenerate it after upgrading PrimeReact:

```bash
cd frontend
node scripts/build-brand-theme.js
```

## Page layout

Every list or management page follows the same top-to-bottom order:

1. **Header** — `EmployeePageHeader`: breadcrumb, title, one-line subtitle, actions on the right.
2. **Related links** (optional) — `EmployeeRelatedLinks` for sibling pages.
3. **Toolbar** — filters, sort and search in a `div.page-toolbar`.
4. **Content** — a table or cards inside `div.page-panel` (or a Bootstrap `Card`).

```jsx
<EmployeePageHeader
  title="Airports"
  subtitle="Airports IndoThai handles, with their handling company and location."
  items={[{ label: "Airports" }]}
  primaryLabel="Add airport"
  onPrimary={() => setVisibleRight(true)}
  extra={<Button label="Upload CSV" icon="pi pi-file-excel" className="py-2" outlined onClick={openCsv} />}
/>
<EmployeeRelatedLinks links={[{ label: "Airlines", to: EMPLOYEE_ROUTES.airlines }]} />
<div className="page-toolbar">
  <span className="page-toolbar__label">Sort by</span>
  <Form.Select>…</Form.Select>
</div>
<div className="page-panel">
  <Table responsive hover>…</Table>
</div>
```

Do not hand-build headers with `Row`/`Col`/`Breadcrumb`; that is how pages drifted
apart (missing titles, wrapped labels, clipped buttons).

## Buttons

- **One primary action per page**, in the header, orange: a plain `<Button>` (no `severity`).
  Label it as a verb + noun: "Add airport", "Create SGHA", not "Add New" or "Airport".
- **Secondary actions**: `<Button outlined>` (purple outline). No green/teal/grey variants for
  ordinary secondary actions.
- **Destructive**: `severity="danger"`, and confirm before deleting.
- **Row actions**: icon-only `text` buttons with a `tooltip`; keep them on one line (`text-nowrap`).
- Avoid `severity="help"`/`"info"`/`"success"` for page actions — they read as different
  brands on different pages.

## Tables

- Header row uses the neutral `--it-head` background (applied globally; do not add `table-primary`
  for colour).
- Give fixed widths only to short columns (S. No., dates, amounts, actions). Leave text columns
  (name, description, remarks) without a width so they share the rest — the global
  `table-layout: fixed` squeezes un-sized columns otherwise.
- Wide tables go in a horizontally scrolling wrapper; keep the actions column visible
  (see `.submission-inbox-table` for the sticky right column).
- Always render an empty state: a single row with `colSpan` equal to the column count,
  or a `.empty-state` block that says what is missing and why.

## Tabs

Use PrimeReact `TabView` or Bootstrap `.nav-tabs`; both are styled the same globally
(orange underline + soft orange background on the active tab). Put counts in a small badge.

## Forms and filters

- Filters live in `.page-toolbar`; don't set inline pixel widths on selects — the toolbar caps
  their width and wraps on small screens.
- Selects and inputs keep the purple-soft fill from `common_style.css`.

## Copy

- Sentence case for titles, buttons and column headers ("Unit of measure", not "Unit Of Measure").
- Every page has a subtitle that says what the page is for, in plain language.
- Empty states say what is missing and what makes it appear.

## Checklist for a new or changed page

- [ ] Uses `EmployeePageHeader` with title + subtitle
- [ ] Exactly one orange primary action
- [ ] Filters in `.page-toolbar`, content in `.page-panel` or a `Card`
- [ ] Table columns sized as above, empty state present, actions reachable at 1280px
- [ ] No raw hex colours; uses `--it-*` variables
- [ ] Checked in the browser at ~1280px wide
