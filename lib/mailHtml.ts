// ── The branded look ─────────────────────────────────────────────────
// Guest mail goes out as plain text plus this: the same words on the site's
// dark terminal card, under the mark, with each link drawn as the site's own
// button (.cta and .btn2 in app/globals.css: off-white, never green). Built
// from the text, so the two cannot say different things. Tables and inline
// styles because mail clients drop most else, and a PNG because they drop SVG.

import { randomUUID } from 'node:crypto';

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const URL_LINE = /^https?:\/\/\S+$/;
const FONT = "ui-monospace,'SF Mono',Menlo,Consolas,'Roboto Mono',monospace";

export type MailLook = {
  /** What each link's button says. A link not named here reads OPEN. */
  buttons?: Record<string, string>;
  /** A line to set large, such as the address. */
  big?: string;
  /** Housekeeping lines, set small and grey. */
  small?: string[];
  /** Their chain's colour, once they have seen it: the mark and the lit button. */
  chain?: { name: string; hex: string } | null;
};

/** The first button is the action we want tapped (lit); the rest are framed.
 *  A real border, which Outlook keeps (it drops gradients). Gmail would
 *  recolour it, so there it is hidden and a gradient behind shows instead. */
function button(url: string, label: string, primary: boolean, accent: string): string {
  const frame = primary ? accent : '#4a4a47';
  const glow = primary ? `box-shadow:0 0 14px ${accent}4d;` : '';
  const ink = primary ? accent : '#e6e6e3';
  const link = `<a href="${escape(url)}"${primary ? ' class="ac"' : ''} style="display:block;padding:14px 12px;text-align:center;border:1px solid ${frame};border-radius:3px;font-family:${FONT};font-size:14px;letter-spacing:1px;color:${ink};text-decoration:none;${primary ? 'font-weight:700' : ''}">${escape(label)}</a>`;
  return `<div class="fr" style="margin:8px 0;border-radius:3px;background:${frame} linear-gradient(${frame},${frame});${glow}"><div style="border-radius:2px;${DARK}">${keep(link)}</div></div>`;
}

/*
 * Gmail on iPhone, in dark mode, flips a dark mail to light whatever its meta
 * tags say. A gradient is an image to it, so it leaves that background alone;
 * the text it still flips is flipped back by the two blend layers. "u + .body"
 * matches only inside Gmail, and where nothing was flipped the black layers
 * change nothing.
 */
const DARK = 'background:#08090b linear-gradient(#08090b,#08090b)';
const GMAIL_CSS =
  'u + .body .gs{background:#000;mix-blend-mode:screen}u + .body .gd{background:#000;mix-blend-mode:difference}' +
  // Flipping back would turn a chain colour into its opposite, so in Gmail
  // the lit label is off-white; the mark, rule and frame still wear the colour.
  'u + .body .ac{color:#e6e6e3!important}' +
  'u + .body .fr{padding:1px!important}u + .body .fr a{border-color:transparent!important}' +
  'u + .body .rl{border-top-color:transparent!important}' +
  // Outlook marks what its dark mode recoloured; put the black back.
  '[data-ogsb] .bg{background-color:#08090b!important}';
/** Times and dates, broken up unseen so mail apps do not make them links. */
const unlinked = (s: string) => s.replace(/(\d)([.:])(?=\d)/g, '$1&#8204;$2&#8204;');
const keep = (inner: string, style = '') =>
  `<div class="gs"${style}><div class="gd">${inner}</div></div>`;

export function mailHtml(text: string, look: MailLook = {}): string {
  const lines = text.split('\n');
  // The mark is served by the same site the mail's own link points at.
  const first = lines.find((l) => URL_LINE.test(l));
  const accent = look.chain?.hex ?? '#e6e6e3';
  const tone = look.chain ? `color=${encodeURIComponent(look.chain.name)}` : 'tone=plain';
  const logo = first ? `${new URL(first).origin}/api/pass/mark?${tone}&size=192` : null;
  let buttons = 0;
  let body = '';
  let run = '';
  const flush = () => {
    if (run) body += keep(run);
    run = '';
  };
  lines
    .forEach((l, i) => {
      const html = draw(l, i);
      if (URL_LINE.test(l)) {
        flush();
        body += html;
      } else run += html;
    });
  flush();
  function draw(l: string, i: number): string {
      if (!l) return '<div style="height:16px;line-height:16px">&nbsp;</div>';
      if (URL_LINE.test(l)) return button(l, look.buttons?.[l] ?? 'OPEN', buttons++ === 0, accent);
      // The first line is the headline.
      if (i === 0) return `<div style="font-size:22px;line-height:1.3;font-weight:700;letter-spacing:1px">${unlinked(escape(l))}</div>`;
      if (l === look.big) return `<div style="font-size:19px;line-height:1.4;font-weight:700">${unlinked(escape(l))}</div>`;
      if (look.small?.includes(l)) return `<div style="font-size:11px;line-height:1.8;color:#94948f">${unlinked(escape(l))}</div>`;
      return `<div>${unlinked(escape(l))}</div>`;
  }
  const bg = first ? `${new URL(first).origin}/mail-bg.png` : null;
  const picture = bg ? ` background="${escape(bg)}"` : '';
  const painted = bg ? `background:#08090b url('${escape(bg)}')` : DARK;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><meta name="supported-color-schemes" content="dark"><style>${GMAIL_CSS}</style></head>
<body class="body" style="margin:0;padding:0;${DARK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#08090b" class="bg"${picture} style="${painted}"><tr><td align="center" class="bg" style="padding:24px 20px;${DARK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:400px">
<tr><td style="padding-bottom:20px;font-family:${FONT};color:#e6e6e3;font-size:19px;font-weight:700;letter-spacing:6px">
${logo ? `<img src="${escape(logo)}" width="64" height="64" alt="" style="vertical-align:middle;margin-right:10px;border:0">` : ''}${keep('HYPERLINK', ' style="display:inline-block;vertical-align:middle"')}</td></tr>
<tr><td height="1" class="rl" style="height:1px;line-height:1px;font-size:1px;border-top:1px solid ${look.chain ? accent : '#3a3a38'};background:${look.chain ? accent : '#3a3a38'} linear-gradient(${look.chain ? `${accent},${accent}` : '#3a3a38,#3a3a38'})">&nbsp;</td></tr>
<tr><td style="font-family:${FONT};color:#e6e6e3;font-size:14px;line-height:1.6;padding-top:28px">${body}</td></tr>
</table></td></tr></table>
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#08090b">${randomUUID()}</div></body></html>`;
}
