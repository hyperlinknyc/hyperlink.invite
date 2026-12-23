// ── The branded look ─────────────────────────────────────────────────
// Guest mail goes out as plain text plus this: the same words on the site's
// dark terminal card, under the mark. Built from the text, so the two can
// never say different things. Tables and inline styles because mail clients
// drop most else, and a PNG because they drop SVG.

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const URL_LINE = /^https?:\/\/\S+$/;
const FONT = "ui-monospace,'SF Mono',Menlo,Consolas,'Roboto Mono',monospace";

export function mailHtml(text: string): string {
  const lines = text.split('\n');
  // The mark is served by the same site the mail's own link points at.
  const first = lines.find((l) => URL_LINE.test(l));
  const logo = first ? `${new URL(first).origin}/api/pass/mark?tone=plain&size=192` : null;
  const body = lines
    .map((l) => {
      if (!l) return '<div style="height:16px">&nbsp;</div>';
      if (URL_LINE.test(l)) {
        const u = escape(l);
        return `<div style="word-break:break-all"><a href="${u}" style="color:#3ee63e">${u}</a></div>`;
      }
      return `<div>${escape(l)}</div>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;padding:0;background:#08090b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#08090b"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px">
<tr><td align="center" style="padding-bottom:24px;font-family:${FONT};color:#e6e6e3;font-size:18px;letter-spacing:6px">
${logo ? `<img src="${escape(logo)}" width="96" height="96" alt="" style="display:block;margin:0 auto 8px;border:0">` : ''}HYPERLINK</td></tr>
<tr><td style="font-family:${FONT};color:#e6e6e3;font-size:14px;line-height:1.6;border-top:1px solid #3a3a38;padding-top:24px">${body}</td></tr>
</table></td></tr></table></body></html>`;
}
