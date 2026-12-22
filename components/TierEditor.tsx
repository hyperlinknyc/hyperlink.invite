'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SPLIT_PCT,
  DEFAULT_VENUE_FIRST_CENTS,
  SUGGESTED_TIERS,
  TAGLINE_MAX,
  dollars,
  floorEstimate,
  validateTiers,
  wavePrice,
  yourShare,
  type Tier,
  type TierDraft,
  type TierStatus,
} from '@/lib/tierMath';

/** What each tier has done in the live world, from /api/admin/state. */
export type TierSales = {
  tiers: {
    id: number;
    paid: number;
    held: number;
    revenue: number;
    /** Effective cap: released waves + sponsored places. Null: no limit. */
    cap?: number | null;
    released?: number | null;
    sponsored?: number;
    opened?: number;
    status?: TierStatus;
  }[];
  revenue: number;
  paid: number;
  /** Of `paid`, the tickets that open waves: at the wave price or more. */
  wavePaid: number;
};

/**
 * A row as it is typed: dollars and blanks, not cents and nulls. `key` is
 * stable across reordering and is what a sponsorship points at, because a
 * row added since the last save has no id yet.
 */
type Row = {
  key: string;
  id?: number;
  name: string;
  blurb: string;
  /** The few words on the tier's row of the guest's list. */
  tagline: string;
  price: string;
  cap: string;
  /** Key of the row this one sponsors, or ''. */
  sponsors: string;
  every: string;
  step: string;
  per: string;
  /** Extra invitations once paid. Blank is none. */
  bonus: string;
};

let fresh = 0;
const newKey = () => `n${++fresh}`;
const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
const money = (cents: number) => (cents / 100).toFixed(cents % 100 ? 2 : 0);

const savedRows = (tiers: Tier[]): Row[] =>
  tiers.map((t) => ({
    key: `t${t.id}`,
    id: t.id,
    name: t.name,
    blurb: t.blurb,
    tagline: t.tagline ?? '',
    price: money(t.price),
    cap: str(t.cap),
    sponsors: t.sponsorsTierId === null ? '' : `t${t.sponsorsTierId}`,
    every: str(t.sponsorEvery),
    step: str(t.releaseStep),
    per: str(t.releaseEvery),
    bonus: t.bonusInvites ? String(t.bonusInvites) : '',
  }));

/** A preset (sponsorship by index) as rows, keeping the keys and ids of the
 *  rows it lands on so loading it over saved tiers edits them in place. */
function presetRows(list: TierDraft[], over: Row[]): Row[] {
  // A row of the same name keeps its key and id, so its sales and holds stay
  // with it. Matched by name and never by position: the preset's order need
  // not be the saved order, and reusing ids by position would rename a sold
  // $35 tier into the $5 one, sales and all.
  const norm = (n: string) => n.trim().toUpperCase();
  const free = [...over];
  const match = list.map((t) => {
    const i = free.findIndex((r) => norm(r.name) === norm(t.name));
    return i < 0 ? undefined : free.splice(i, 1)[0];
  });
  const keys = match.map((r) => r?.key ?? newKey());
  return list.map((t, i) => ({
    key: keys[i],
    ...(match[i]?.id ? { id: match[i]!.id } : {}),
    name: t.name,
    blurb: t.blurb,
    tagline: t.tagline ?? '',
    price: money(t.price),
    cap: str(t.cap),
    sponsors: t.sponsors === null || t.sponsors === undefined ? '' : (keys[t.sponsors] ?? ''),
    every: str(t.sponsorEvery),
    step: str(t.releaseStep),
    per: str(t.releaseEvery),
    bonus: t.bonusInvites ? String(t.bonusInvites) : '',
  }));
}

/**
 * A text box as tall as its text, so a long description can be read and
 * edited on a phone instead of scrolling sideways inside one line. Enter
 * adds no line break: the description is one line on the card.
 */
function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [props.value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      {...props}
      style={{ resize: 'none', overflow: 'hidden', ...props.style }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
        props.onKeyDown?.(e);
      }}
    />
  );
}

/** Back to the saved shape. A field that does not parse is NaN and named. */
function toDrafts(rows: Row[]): (TierDraft & { bad?: string })[] {
  const at = new Map(rows.map((r, i) => [r.key, i]));
  const whole = (v: string) => {
    const t = v.trim();
    return t === '' ? null : /^\d+$/.test(t) ? Number(t) : NaN;
  };
  return rows.map((r) => {
    const price = String(r.price).replace(/[$,\s]/g, '');
    const okPrice = /^\d+(\.\d{1,2})?$/.test(price);
    const cap = whole(r.cap);
    const every = whole(r.every);
    const step = whole(r.step);
    const per = whole(r.per);
    const bonus = whole(r.bonus ?? '');
    const sponsors = r.sponsors ? (at.get(r.sponsors) ?? -1) : null;
    const bad = !okPrice
      ? 'price must be a dollar amount'
      : Number.isNaN(cap)
        ? 'limit must be blank or a whole number'
        : [every, step, per].some((n) => Number.isNaN(n))
          ? 'sponsor and wave numbers must be whole numbers'
          : Number.isNaN(bonus)
            ? 'extra invites must be blank or a whole number'
            : undefined;
    return {
      ...(r.id ? { id: r.id } : {}),
      name: r.name.trim(),
      blurb: r.blurb.trim(),
      tagline: r.tagline.trim(),
      price: okPrice ? Math.round(parseFloat(price) * 100) : NaN,
      cap,
      sponsors,
      sponsorEvery: sponsors === null ? null : every,
      releaseStep: cap === null ? null : step,
      releaseEvery: cap === null ? null : per,
      bonusInvites: bonus ?? 0,
      ...(bad ? { bad } : {}),
    };
  });
}

const field: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  borderBottom: '1px solid var(--faint)',
  outline: 'none',
  color: 'var(--text)',
  font: 'inherit',
  textShadow: 'inherit',
  minWidth: 0,
  padding: '1px 2px',
};

/**
 * The sliding scale, edited in place.
 *
 * Kept apart from the event settings because it saves as a list: the order
 * is the order guests see, and a tier removed here is retired rather than
 * deleted, so a ticket already sold at it keeps its name in the export.
 *
 * Under the rows is the worst case for a full room — every guest taking the
 * cheapest ticket still available — and what reaches the organiser from it
 * once Stripe and the venue's first cut are paid, which is the number the
 * limits should be set against.
 */
export default function TierEditor({
  tiers,
  splitPct,
  venueFirst,
  passCardFee = false,
  sales,
  capacity,
  post,
  say,
  refresh,
}: {
  tiers: Tier[];
  splitPct?: number;
  venueFirst?: number;
  /** Guests pay Stripe's fee on top, so none comes out of the takings. */
  passCardFee?: boolean;
  sales?: TierSales;
  capacity: number;
  post: (path: string, body: unknown) => Promise<{ ok?: boolean; error?: string }>;
  say: (msg: string) => void;
  refresh: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => savedRows(tiers));
  const dirty = useRef(false);
  /** Edited since the last save or revert: drawn on screen, so nobody
   *  leaves thinking [LOAD SUGGESTED] put anything on sale. */
  const [touched, setTouched] = useState(false);

  // The admin page refreshes every 15 seconds. Half-typed tiers survive it.
  const savedKey = JSON.stringify(tiers);
  useEffect(() => {
    if (!dirty.current) setRows(savedRows(tiers));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  // The split and the venue's cut, saved in settings so they outlive a
  // reload. Typed freely, saved when the field is left (or on Enter).
  const [split, setSplit] = useState(str(splitPct ?? DEFAULT_SPLIT_PCT));
  const [venue, setVenue] = useState(money(venueFirst ?? DEFAULT_VENUE_FIRST_CENTS));
  const moneyDirty = useRef(false);
  useEffect(() => {
    if (moneyDirty.current) return;
    setSplit(str(splitPct ?? DEFAULT_SPLIT_PCT));
    setVenue(money(venueFirst ?? DEFAULT_VENUE_FIRST_CENTS));
  }, [splitPct, venueFirst]);

  const splitNum = Math.min(100, Math.max(0, Math.round(Number(split) || 0)));
  const venueText = venue.replace(/[$,\s]/g, '');
  const venueCents = /^\d+(\.\d{1,2})?$/.test(venueText) ? Math.round(parseFloat(venueText) * 100) : 0;

  async function saveMoney() {
    if (!moneyDirty.current) return;
    if (!/^\d+(\.\d{1,2})?$/.test(venueText)) {
      say('REJECTED: VENUE FIRST $ must be a dollar amount, e.g. 350');
      return;
    }
    const res = await post('/api/admin/settings', { splitPct: splitNum, venueFirst: venueCents });
    if (res.ok) {
      moneyDirty.current = false;
      say(`SPLIT SAVED — ${splitNum}% AFTER THE VENUE'S FIRST ${dollars(venueCents)}.`);
      refresh();
    } else {
      say(`REJECTED: ${res.error ?? 'unknown error'}`);
    }
  }

  const edit = (next: Row[]) => {
    dirty.current = true;
    setTouched(true);
    setRows(next);
  };
  const set = (i: number, patch: Partial<Row>) =>
    edit(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    edit(next);
  };
  // A removed tier takes any sponsorship of it along.
  const remove = (i: number) => {
    const gone = rows[i].key;
    edit(
      rows
        .filter((_, j) => j !== i)
        .map((r) => (r.sponsors === gone ? { ...r, sponsors: '', every: '' } : r))
    );
  };

  const drafts = toDrafts(rows);
  const usable = drafts.filter((t) => Number.isFinite(t.price) && !Number.isNaN(t.cap));
  const floor = useMemo(
    () => floorEstimate(usable.map((t) => ({ price: t.price, cap: t.cap })), capacity, passCardFee),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(usable), capacity, passCardFee]
  );
  const unsaved =
    touched && JSON.stringify(toDrafts(rows)) !== JSON.stringify(toDrafts(savedRows(tiers)));
  const stat = new Map((sales?.tiers ?? []).map((s) => [s.id, s]));
  const savedById = new Map(tiers.map((t) => [t.id, t]));

  async function save() {
    const bad = drafts.findIndex((t) => t.bad);
    if (bad >= 0) {
      say(`REJECTED: tier ${bad + 1}: ${drafts[bad].bad}`);
      return;
    }
    const list = drafts.map(({ bad: _bad, ...t }) => t);
    const err = validateTiers(list);
    if (err) {
      say(`REJECTED: ${err}`);
      return;
    }
    const res = await post('/api/admin/tiers', { tiers: list });
    if (res.ok) {
      dirty.current = false;
      setTouched(false);
      say(
        list.length
          ? `TIERS SAVED — ${list.length} ON SALE. LIVE IMMEDIATELY.`
          : 'TIERS CLEARED — TICKET $ IS THE PRICE AGAIN.'
      );
      refresh();
    } else {
      say(`REJECTED: ${res.error ?? 'unknown error'}`);
    }
  }

  /** What a ticket must cost to open a wave: as saved, for the sales line,
   *  and as typed, for the wave fields. */
  const savedBar = wavePrice(tiers);
  const bar = wavePrice(usable);

  /** The admin's view of a saved tier: real numbers, which guests never get.
   *  Parts are joined by " · "; each is a few chunks that a phone may break
   *  between, never inside. */
  function statLine(r: Row): string[][] | null {
    const s = r.id ? stat.get(r.id) : undefined;
    if (!s) return null;
    const parts: string[][] = [[`SOLD ${s.paid}`]];
    if (s.held) parts.push([`HELD ${s.held}`]);
    if (s.cap !== null && s.cap !== undefined) {
      const saved = r.id ? savedById.get(r.id) : undefined;
      const full = saved?.cap ?? null;
      const open = [`OPEN NOW ${s.cap}`];
      if (full !== null && s.released !== null && s.released !== undefined && s.released < full) {
        const next =
          saved?.releaseEvery && sales
            ? saved.releaseEvery * (1 + Math.floor(sales.wavePaid / saved.releaseEvery))
            : null;
        if (next === null || !sales) open.push(`(${s.released} OF ${full} RELEASED)`);
        else
          open.push(
            `(${s.released} OF ${full} RELEASED,`,
            `NEXT WAVE AT ${next}`,
            `${savedBar === null ? 'PAID' : `PAID AT ${dollars(savedBar)}+`},`,
            `${sales.wavePaid} SO FAR)`
          );
      }
      if (s.sponsored) open.push(`+${s.sponsored} SPONSORED`);
      parts.push(open);
      parts.push([`LEFT ${Math.max(0, s.cap - s.paid - s.held)}`]);
    }
    if (s.opened) parts.push([`OPENED ${s.opened} SPOT${s.opened === 1 ? '' : 'S'}`]);
    if (s.revenue) parts.push([`${dollars(s.revenue)} TAKEN`]);
    if (s.status === 'soon') parts.push(['GUESTS SEE:', 'MORE SOON']);
    if (s.status === 'soldout') parts.push(['GUESTS SEE:', 'SOLD OUT']);
    return parts;
  }

  const netShare = yourShare(floor.net, venueCents, splitNum);
  const grossShare = yourShare(floor.gross, venueCents, splitNum);

  return (
    <div className="admin-block">
      <div className="line dim">── TICKET TIERS ─────────────────────</div>
      <div className="line dim">
        A sliding scale: each guest picks one. While any are saved they replace TICKET $.
        Sold through the card form, so they need Stripe keys — with only a TICKET URL the
        guest pays on that page instead. Blank limit = unlimited. Limits count per world.
        Guests never see counts: a limited tier says LIMITED, one waiting on a wave or a
        sponsor says MORE SOON. Only tickets at the cheapest unlimited price or more open a
        wave{bar === null ? '' : ` (${dollars(bar)} and up)`}: the cheap tiers never open each
        other.
      </div>

      {rows.length === 0 && <div className="line dim">NO TIERS — ONE PRICE (TICKET $) FOR EVERYONE.</div>}

      {rows.map((r, i) => {
        const capped = r.cap.trim() !== '';
        const targets = rows.filter((o) => o.key !== r.key && o.cap.trim() !== '');
        const line = statLine(r);
        return (
          <div key={r.key} className="tier-row">
            <span className="dim tier-num">{i + 1}</span>
            <div className="tier-body">
              <div className="line field">
                <input
                  style={{ ...field, flex: '1 1 12em' }}
                  value={r.name}
                  placeholder="NAME"
                  aria-label={`tier ${i + 1} name`}
                  onChange={(e) => set(i, { name: e.target.value })}
                />
                {/* Price, limit and the row buttons travel together: on a
                    phone they drop under the name as one line. */}
                <span className="grps">
                  <span className="grp">
                    <span className="dim">$</span>
                    <input
                      style={{ ...field, flex: '0 0 auto', width: '4.5em' }}
                      value={r.price}
                      inputMode="decimal"
                      aria-label={`tier ${i + 1} price in dollars`}
                      onChange={(e) => set(i, { price: e.target.value })}
                    />
                  </span>
                  <span className="grp">
                    <span className="dim">LIMIT</span>
                    <input
                      style={{ ...field, flex: '0 0 auto', width: '4em' }}
                      value={r.cap}
                      placeholder="∞"
                      inputMode="numeric"
                      aria-label={`tier ${i + 1} limit, blank for unlimited`}
                      onChange={(e) => set(i, { cap: e.target.value })}
                    />
                  </span>
                  <span className="grp">
                    <span className="act" onClick={() => move(i, -1)} aria-label="move up">[↑]</span>
                    <span className="act" onClick={() => move(i, 1)} aria-label="move down">[↓]</span>
                    <span className="act" onClick={() => remove(i)} aria-label="remove">[×]</span>
                  </span>
                </span>
              </div>
              <div className="line field">
                <span className="grp shrink" style={{ flex: '1 1 auto' }}>
                  <span className="dim">SHORT LINE</span>
                  <input
                    style={{ ...field, flex: '1 1 auto', minWidth: 0 }}
                    value={r.tagline}
                    maxLength={TAGLINE_MAX}
                    placeholder="A FEW WORDS (on its row of the list)"
                    aria-label={`tier ${i + 1} short line, shown on its row of the list`}
                    onChange={(e) => set(i, { tagline: e.target.value })}
                  />
                </span>
              </div>
              <div className="line field">
                <Grow
                  style={{ ...field, flex: '1 1 20em' }}
                  value={r.blurb}
                  placeholder="WHAT IT IS FOR (opens once the tier is picked)"
                  aria-label={`tier ${i + 1} description`}
                  onChange={(e) => set(i, { blurb: e.target.value.replace(/\s*\n\s*/g, ' ') })}
                />
              </div>
              <div className="line field">
                {/* The perk that makes a pricier tier about what the guest
                    gets: invitations of their own, minted once it is paid. */}
                <span className="grp">
                  <span className="dim">EXTRA INVITES</span>
                  <input
                    style={{ ...field, flex: '0 0 auto', width: '2.5em' }}
                    value={r.bonus}
                    placeholder="0"
                    inputMode="numeric"
                    aria-label={`tier ${i + 1} extra invites once paid, blank for none`}
                    onChange={(e) => set(i, { bonus: e.target.value })}
                  />
                </span>
                <span className="grp shrink">
                  <span className="dim">SPONSORS</span>
                  <select
                    style={{ ...field, background: 'var(--bg)', maxWidth: '100%' }}
                    value={r.sponsors}
                    aria-label={`tier ${i + 1} sponsors`}
                    onChange={(e) =>
                      set(i, { sponsors: e.target.value, every: e.target.value ? r.every || '2' : '' })
                    }
                  >
                    <option value="">NONE</option>
                    {targets.map((o) => (
                      <option key={o.key} value={o.key}>
                        {`${rows.indexOf(o) + 1} ${o.name || 'UNNAMED'}`}
                      </option>
                    ))}
                    {/* Still shown if its limit was cleared, so the save can say why. */}
                    {r.sponsors && !targets.some((o) => o.key === r.sponsors) && (
                      <option value={r.sponsors}>(NOT A LIMITED TIER)</option>
                    )}
                  </select>
                </span>
                {r.sponsors && (
                  <span className="grp">
                    <span className="dim">+1 SPOT EVERY</span>
                    <input
                      style={{ ...field, flex: '0 0 auto', width: '3em' }}
                      value={r.every}
                      inputMode="numeric"
                      aria-label={`tier ${i + 1} paid tickets per sponsored spot`}
                      onChange={(e) => set(i, { every: e.target.value })}
                    />
                    <span className="dim">PAID</span>
                  </span>
                )}
                {capped && (
                  <span className="grps">
                    <span className="grp">
                      <span className="dim">WAVES OF</span>
                      <input
                        style={{ ...field, flex: '0 0 auto', width: '3em' }}
                        value={r.step}
                        placeholder="all"
                        inputMode="numeric"
                        aria-label={`tier ${i + 1} spots per wave, blank for all at once`}
                        onChange={(e) => set(i, { step: e.target.value })}
                      />
                    </span>
                    <span className="grp">
                      <span className="dim">NEXT EVERY</span>
                      <input
                        style={{ ...field, flex: '0 0 auto', width: '3em' }}
                        value={r.per}
                        placeholder="—"
                        inputMode="numeric"
                        aria-label={`tier ${i + 1} tickets paid${bar === null ? '' : ` at ${dollars(bar)} or more`} per new wave`}
                        onChange={(e) => set(i, { per: e.target.value })}
                      />
                      <span className="dim">
                        {bar === null ? 'SOLD' : `SOLD AT ${dollars(bar)}+`}
                      </span>
                    </span>
                  </span>
                )}
              </div>
              {line && (
                <div className="line dim">
                  {line.map((part, k) => (
                    <React.Fragment key={k}>
                      {k > 0 && ' · '}
                      {part.map((chunk, j) => (
                        <React.Fragment key={j}>
                          {j > 0 && ' '}
                          <span className="nw">{chunk}</span>
                        </React.Fragment>
                      ))}
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}

      {unsaved ? (
        <div className="line warn">
          {`NOT SAVED — GUESTS STILL SEE ${
            tiers.length ? `THE ${tiers.length} TIERS SAVED BEFORE` : 'ONE PRICE (TICKET $), NO PICKER'
          }. PRESS [SAVE TIERS] TO PUT THESE ON SALE.`}
        </div>
      ) : tiers.length > 0 ? (
        <div className="line dim">
          {`ON SALE NOW: ${tiers.length} TIER${tiers.length === 1 ? '' : 'S'} — GUESTS PICK ONE. TICKET $ IS IGNORED WHILE ANY ARE SAVED.`}
        </div>
      ) : null}
      <div className="line">
        <span
          className="act"
          onClick={() =>
            edit([
              ...rows,
              { key: newKey(), name: '', blurb: '', tagline: '', price: '', cap: '', sponsors: '', every: '', step: '', per: '', bonus: '' },
            ])
          }
        >
          [+ ADD TIER]
        </span>{' '}
        <span
          className="act"
          onClick={() => {
            if (rows.length && !window.confirm('Replace the rows above with the suggested sliding scale? Nothing is saved until [SAVE TIERS].')) return;
            edit(presetRows(SUGGESTED_TIERS, rows));
            say('SUGGESTED TIERS LOADED — REVIEW, THEN [SAVE TIERS].');
          }}
        >
          [LOAD SUGGESTED]
        </span>{' '}
        <span className={unsaved ? 'act warn' : 'act'} onClick={save}>
          [SAVE TIERS]
        </span>{' '}
        <span
          className="act"
          onClick={() => {
            dirty.current = false;
            setTouched(false);
            setRows(savedRows(tiers));
            say('TIERS REVERTED.');
          }}
        >
          [REVERT]
        </span>
      </div>

      {usable.length > 0 && capacity > 0 && (
        <>
          <div className="line dim" style={{ marginTop: '0.6em' }}>
            {`WORST CASE, ${capacity} SEATS FULL — EVERYONE TAKES THE CHEAPEST TICKET LEFT:`}
          </div>
          <div className="line">
            <span className="nw">{`GROSS ${dollars(floor.gross)}`}</span>{' · '}
            <span className="nw">
              {passCardFee ? 'STRIPE PAID BY GUESTS' : `STRIPE ~${dollars(floor.fees)}`}
            </span>{' · '}
            <span className="nw">{`NET ~${dollars(floor.net)}`}</span>
          </div>
          <div className="line field">
            <span className="grp">
              <span>YOUR SHARE</span>
              <input
                style={{ ...field, flex: '0 0 auto', width: '3em' }}
                value={split}
                inputMode="numeric"
                aria-label="your share, percent"
                onChange={(e) => {
                  moneyDirty.current = true;
                  setSplit(e.target.value);
                }}
                onBlur={saveMoney}
                onKeyDown={(e) => e.key === 'Enter' && saveMoney()}
              />
              <span>%</span>
            </span>
            <span className="grp">
              <span>AFTER VENUE FIRST $</span>
              <input
                style={{ ...field, flex: '0 0 auto', width: '4.5em' }}
                value={venue}
                inputMode="decimal"
                aria-label="the venue's first cut, in dollars"
                onChange={(e) => {
                  moneyDirty.current = true;
                  setVenue(e.target.value);
                }}
                onBlur={saveMoney}
                onKeyDown={(e) => e.key === 'Enter' && saveMoney()}
              />
            </span>
          </div>
          <div className="line">
            <span className="nw">{`YOURS = (NET − ${dollars(venueCents)})`}</span>{' '}
            <span className="nw">{`× ${splitNum}% = ~${dollars(netShare)}`}</span>{' '}
            <span className="dim nw">{`(AGAINST GROSS: ${dollars(grossShare)})`}</span>
          </div>
          {floor.unsold > 0 && (
            <div className="line warn">
              {`${floor.unsold} SEATS HAVE NO TICKET — EVERY TIER IS LIMITED. LEAVE ONE UNLIMITED.`}
            </div>
          )}
          <div className="line dim">
            Real takings land above this: anyone choosing a higher tier only adds to it.
            Waves and sponsored spots can&apos;t lower it — a wave only holds cheap spots back,
            and a sponsored $5 is paid for by the tickets that opened it. Counts the full
            limits; capacity is the live CAPACITY setting.
          </div>
        </>
      )}
      {sales && sales.paid > 0 && (
        <div className="line">{`PAID SO FAR: ${sales.paid} TICKETS · ${dollars(sales.revenue)}`}</div>
      )}
    </div>
  );
}
