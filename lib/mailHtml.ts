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

/** The first button is the action we want tapped (lit); the rest are framed. */
function button(url: string, label: string, primary: boolean, accent: string): string {
  const frame = primary ? accent : '#4a4a47';
  const glow = primary ? `box-shadow:0 0 14px ${accent}4d;` : '';
  const ink = primary ? accent : '#e6e6e3';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0"><tr><td align="center" style="border:1px solid ${frame};border-radius:3px;${glow}">
<a href="${escape(url)}" style="display:block;padding:14px 12px;font-family:${FONT};font-size:14px;letter-spacing:1px;color:${ink};text-decoration:none;${primary ? 'font-weight:700' : ''}">${escape(label)}</a></td></tr></table>`;
}

export function mailHtml(text: string, look: MailLook = {}): string {
  const lines = text.split('\n');
  // The mark is served by the same site the mail's own link points at.
  const first = lines.find((l) => URL_LINE.test(l));
  const accent = look.chain?.hex ?? '#e6e6e3';
  const tone = look.chain ? `color=${encodeURIComponent(look.chain.name)}` : 'tone=plain';
  const logo = first ? `${new URL(first).origin}/api/pass/mark?${tone}&size=192` : null;
  let buttons = 0;
  const body = lines
    .map((l, i) => {
      if (!l) return '<div style="height:16px;line-height:16px">&nbsp;</div>';
      if (URL_LINE.test(l)) return button(l, look.buttons?.[l] ?? 'OPEN', buttons++ === 0, accent);
      // The first line is the headline.
      if (i === 0) return `<div style="font-size:22px;line-height:1.3;font-weight:700;letter-spacing:1px">${escape(l)}</div>`;
      if (l === look.big) return `<div style="font-size:19px;line-height:1.4;font-weight:700">${escape(l)}</div>`;
      if (look.small?.includes(l)) return `<div style="font-size:11px;line-height:1.8;color:#94948f">${escape(l)}</div>`;
      return `<div>${escape(l)}</div>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background:#08090b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#08090b"><tr><td align="center" style="padding:24px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:400px">
<tr><td style="padding-bottom:20px;border-bottom:1px solid ${look.chain ? accent : '#3a3a38'};font-family:${FONT};color:#e6e6e3;font-size:19px;font-weight:700;letter-spacing:6px">
${logo ? `<img src="${escape(logo)}" width="64" height="64" alt="" style="vertical-align:middle;margin-right:10px;border:0">` : ''}<span style="vertical-align:middle">HYPERLINK</span></td></tr>
<tr><td style="font-family:${FONT};color:#e6e6e3;font-size:14px;line-height:1.6;padding-top:28px">${body}</td></tr>
</table></td></tr></table>
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#08090b">${randomUUID()}</div></body></html>`;
}
