/**
 * Visual constants for the SGHA Annex B1.0 (SDA) PDF.
 * Page size and margins match the Word section setup (A4).
 * Colours follow IndoThai branding: purple titles, grey banners, black body.
 * jsPDF has no Arial; Helvetica is the metric fallback.
 */

export const SDA_PDF = {
  page: {
    format: "a4",
    orientation: "portrait",
    width: 210,
    height: 297,
  },
  margin: {
    left: 12.7,
    right: 12.7,
    top: 18,
    // Room for address lines + IndoThai footer strip.
    bottom: 30,
    header: 8,
    footer: 10,
  },
  /** Body starts just below the IndoThai mark. */
  contentTop: 30,
  logo: {
    width: 28,
    height: 16.9,
    y: 8,
  },
  /** Same mark, larger and centered, drawn faintly on every page. */
  watermark: {
    width: 96,
    height: 58,
    opacity: 0.18,
  },
  /** Full-width color bar (indothai_pdf_footer.png, 2168×137). */
  footerImage: {
    width: 210,
    height: 12,
  },
  /** Drawn centered just above the color bar on every page. Keys are bold. */
  footerAddress: {
    fontSize: 8,
    lineGap: 3.8,
    lines: [
      [
        { text: "Registered Office : ", bold: true },
        {
          text: "Silver Arcade, Room No S-2, 2nd Floor, 5 JBS Halden Avenue, Kolkata-700 105, ",
          bold: false,
        },
        { text: "P ", bold: true },
        { text: "+91 33 2251 7247/8", bold: false },
      ],
      [
        { text: "E ", bold: true },
        { text: "info@indothai.in     ", bold: false },
        { text: "CIN : ", bold: true },
        { text: "U93090WB2021PTC243001", bold: false },
      ],
    ],
  },
  font: {
    family: "helvetica",
    title: 22,
    subtitle: 10,
    heading: 11,
    body: 10,
    table: 9,
    footer: 9,
    lineFactor: 0.46,
  },
  color: {
    black: [0, 0, 0],
    secondary: [51, 51, 51],
    subtitle: [64, 64, 64],
    titleRed: [123, 63, 152], // #7b3f98 (--it-purple)
    footer: [128, 128, 128],
    link: [5, 99, 193],
    white: [255, 255, 255],
    banner: [191, 191, 191], // #BFBFBF paragraph banners
    sectionRow: [217, 217, 217], // #D9D9D9
    headerAlt: [166, 166, 166], // #A6A6A6
    rowAlt: [242, 242, 242], // #F2F2F2
    rowMuted: [208, 206, 206], // #D0CECE
  },
  clauseNumberWidth: 22,
  partyLabelWidth: 68,
  lineWidth: 0.15,
  cellPadX: 1.2,
  cellPadY: 0.7,
};

export const SDA_COVER_COPY = {
  title: "Standard Ground Handling Agreement",
  subtitle: "SIMPLIFIED PROCEDURE",
  annexHeading: "ANNEX B1.0 - LOCATION(S), AGREED SERVICES AND CHARGES",
};
