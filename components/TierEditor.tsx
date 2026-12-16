'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SUGGESTED_TIERS,
  dollars,
  floorEstimate,
  validateTiers,
  type Tier,
  type TierDraft,
} from '@/lib/tierMath';

/** What each tier has done in the live world, from /api/admin/state. */
export type TierSales = {
  tiers: { id: number; paid: number; held: number; revenue: number }[];
  revenue: number;
  paid: number;
};

/** A row as it is typed: dollars and a blank limit, not cents and null. */
type Row = { id?: number; name: string; blurb: string; price: string; cap: string };

const toRow = (t: TierDraft): Row => ({
  id: t.id,
  name: t.name,
  blurb: t.blurb,
  price: (t.price / 100).toFixed(t.price % 100 ? 2 : 0),
  cap: t.cap === null ? '' : String(t.cap),
});

/** Back to the saved shape. Null price or limit means it did not parse. */
function fromRow(r: Row): (TierDraft & { bad?: string }) {
  const price = String(r.price).replace(/[$,\s]/g, '');
  const cap = String(r.cap).trim();
  const okPrice = /^\d+(\.\d{1,2})?$/.test(price);
  const okCap = cap === '' || /^\d+$/.test(cap);
  return {
    ...(r.id ? { id: r.id } : {}),
    name: r.name.trim(),
    blurb: r.blurb.trim(),
    price: okPrice ? Math.round(parseFloat(price) * 100) : NaN,
    cap: cap === '' ? null : okCap ? Number(cap) : NaN,
    ...(!okPrice ? { bad: 'price must be a dollar amount' } : !okCap ? { bad: 'limit must be blank or a whole number' } : {}),
  };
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
 * cheapest ticket still available — which is the number the limits should be
 * set against, since the cheap tiers are the only part anyone can hold back.
 */
export default function TierEditor({
  tiers,
  sales,
  capacity,
  post,
  say,
  refresh,
}: {
  tiers: Tier[];
  sales?: TierSales;
  capacity: number;
  post: (path: string, body: unknown) => Promise<{ ok?: boolean; error?: string }>;
  say: (msg: string) => void;
  refresh: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => tiers.map(toRow));
  const dirty = useRef(false);
  const [split, setSplit] = useState('50');

  // The admin page refreshes every 15 seconds. Half-typed tiers survive it.
  const savedKey = JSON.stringify(tiers);
  useEffect(() => {
    if (!dirty.current) setRows(tiers.map(toRow));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const edit = (next: Row[]) => {
    dirty.current = true;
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

  const parsed = rows.map(fromRow);
  const usable = parsed.filter((t) => Number.isFinite(t.price) && t.cap !== undefined && !Number.isNaN(t.cap));
  const floor = useMemo(
    () => floorEstimate(usable.map((t) => ({ price: t.price, cap: t.cap })), capacity),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(usable), capacity]
  );
  const share = Math.min(100, Math.max(0, Number(split) || 0)) / 100;
  const stat = new Map((sales?.tiers ?? []).map((s) => [s.id, s]));

  async function save() {
    const bad = parsed.findIndex((t) => t.bad);
    if (bad >= 0) {
      say(`REJECTED: tier ${bad + 1}: ${parsed[bad].bad}`);
      return;
    }
    const list = parsed.map(({ bad: _bad, ...t }) => t);
    const err = validateTiers(list);
    if (err) {
      say(`REJECTED: ${err}`);
      return;
    }
    const res = await post('/api/admin/tiers', { tiers: list });
    if (res.ok) {
      dirty.current = false;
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

  return (
    <div className="admin-block">
      <div className="line dim">── TICKET TIERS ─────────────────────</div>
      <div className="line dim">
        A sliding scale: each guest picks one. While any are saved they replace TICKET $.
        Sold through the card form, so they need Stripe keys — with only a TICKET URL the
        guest pays on that page instead. Blank limit = unlimited. Limits count per world.
      </div>

      {rows.length === 0 && <div className="line dim">NO TIERS — ONE PRICE (TICKET $) FOR EVERYONE.</div>}

      {rows.map((r, i) => {
        const s = r.id ? stat.get(r.id) : undefined;
        const cap = parsed[i].cap;
        const taken = (s?.paid ?? 0) + (s?.held ?? 0);
        return (
          <div key={r.id ?? `new-${i}`} className="tier-row">
            <div className="line field">
              <span className="dim">{`${i + 1}  `}</span>
              <input
                style={{ ...field, flex: '1 1 12em' }}
                value={r.name}
                placeholder="NAME"
                aria-label={`tier ${i + 1} name`}
                onChange={(e) => set(i, { name: e.target.value })}
              />
              <span className="dim">{'  $'}</span>
              <input
                style={{ ...field, width: '4.5em' }}
                value={r.price}
                inputMode="decimal"
                aria-label={`tier ${i + 1} price in dollars`}
                onChange={(e) => set(i, { price: e.target.value })}
              />
              <span className="dim">{'  LIMIT '}</span>
              <input
                style={{ ...field, width: '4em' }}
                value={r.cap}
                placeholder="∞"
                inputMode="numeric"
                aria-label={`tier ${i + 1} limit, blank for unlimited`}
                onChange={(e) => set(i, { cap: e.target.value })}
              />{' '}
              <span className="act" onClick={() => move(i, -1)} aria-label="move up">[↑]</span>
              <span className="act" onClick={() => move(i, 1)} aria-label="move down">[↓]</span>{' '}
              <span className="act" onClick={() => edit(rows.filter((_, j) => j !== i))} aria-label="remove">
                [×]
              </span>
            </div>
            <div className="line field">
              <span className="dim">{'   '}</span>
              <input
                style={{ ...field, flex: '1 1 20em' }}
                value={r.blurb}
                placeholder="WHAT IT IS FOR (shown under the name)"
                aria-label={`tier ${i + 1} description`}
                onChange={(e) => set(i, { blurb: e.target.value })}
              />
            </div>
            {s && (
              <div className="line dim">
                {`   SOLD ${s.paid}`}
                {s.held ? ` · HELD ${s.held}` : ''}
                {cap !== null && Number.isFinite(cap) ? ` · LEFT ${Math.max(0, Number(cap) - taken)}` : ''}
                {s.revenue ? ` · ${dollars(s.revenue)} TAKEN` : ''}
              </div>
            )}
          </div>
        );
      })}

      <div className="line">
        <span
          className="act"
          onClick={() => edit([...rows, { name: '', blurb: '', price: '', cap: '' }])}
        >
          [+ ADD TIER]
        </span>{' '}
        <span
          className="act"
          onClick={() => {
            if (rows.length && !window.confirm('Replace the rows above with the suggested sliding scale? Nothing is saved until [SAVE TIERS].')) return;
            // Keep the ids of rows already saved, in order, so loading the
            // preset over saved tiers edits them rather than retiring them.
            edit(SUGGESTED_TIERS.map((t, i) => toRow({ ...t, id: rows[i]?.id })));
            say('SUGGESTED TIERS LOADED — REVIEW, THEN [SAVE TIERS].');
          }}
        >
          [LOAD SUGGESTED]
        </span>{' '}
        <span className="act" onClick={save}>
          [SAVE TIERS]
        </span>{' '}
        <span
          className="act"
          onClick={() => {
            dirty.current = false;
            setRows(tiers.map(toRow));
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
            {`GROSS ${dollars(floor.gross)} · STRIPE ~${dollars(floor.fees)} · NET ~${dollars(floor.net)}`}
          </div>
          <div className="line field">
            <span>YOUR SHARE </span>
            <input
              style={{ ...field, width: '3em' }}
              value={split}
              inputMode="numeric"
              aria-label="your share of the net, percent"
              onChange={(e) => setSplit(e.target.value)}
            />
            <span>{`% OF NET = ~${dollars(Math.round(floor.net * share))}`}</span>
            <span className="dim">{` (OF GROSS = ${dollars(Math.round(floor.gross * share))})`}</span>
          </div>
          {floor.unsold > 0 && (
            <div className="line warn">
              {`${floor.unsold} SEATS HAVE NO TICKET — EVERY TIER IS LIMITED. LEAVE ONE UNLIMITED.`}
            </div>
          )}
          <div className="line dim">
            Real takings land above this: anyone choosing a higher tier only adds to it.
            Capacity is the live CAPACITY setting.
          </div>
        </>
      )}
      {sales && sales.paid > 0 && (
        <div className="line">{`PAID SO FAR: ${sales.paid} TICKETS · ${dollars(sales.revenue)}`}</div>
      )}
    </div>
  );
}
