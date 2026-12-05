"use client";

import { useCallback, useEffect, useState } from "react";

const SHORT = (s) => (s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "—");
const DURATION_OPTIONS = [
  { secs: 330, label: "5.5 min" },
  { secs: 630, label: "10.5 min" },
  { secs: 900, label: "15 min" },
];

export default function Page() {
  const [cfg, setCfg] = useState(null);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  const [session, setSession] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [durationSecs, setDurationSecs] = useState(330);
  const [legCount, setLegCount] = useState(4);
  const [busy, setBusy] = useState(false);
  const [ledger, setLedger] = useState([]);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem("bands-session") || "null");
      if (s && s.binaryPda) setSession(s);
    } catch {}
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const [c, st] = await Promise.all([
        fetch("/api/config").then((r) => r.json()),
        fetch("/api/state").then((r) => r.json()),
      ]);
      setCfg(c);
      if (st.ok) {
        const last = (st.groups || []).concat(st.markets || [])[0];
        if (last && !session) setSession(null);
      }
    } catch {
      /* leave cfg null; the error banner covers it */
    }
  }, [session]);

  useEffect(() => {
    loadConfig();
    const t = setInterval(loadConfig, 15000);
    return () => clearInterval(t);
  }, [loadConfig]);

  async function call(path, body) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      setResult(data);
      setLedger((l) =>
        [
          {
            at: new Date().toISOString().slice(11, 19),
            path,
            ok: data.ok,
            detail: data.ok
              ? data.reference
                ? `price $${Number(data.reference.value).toFixed(2)} from ${data.reference.source}`
                : `resolved ${data.settledGroups.length + data.settledMarkets.length} market(s)`
              : data.error,
          },
        ].concat(l).slice(0, 12),
      );
      if (data.ok && data.session) {
        localStorage.setItem("bands-session", JSON.stringify(data.session));
        setSession(data.session);
      }
      if (data.ok) {
        const st = await fetch("/api/state").then((r) => r.json());
        if (st.ok) setCfg((c) => ({ ...c, builder: st.builder }));
      }
      return data;
    } catch (e) {
      setErr(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  const expiry = session ? session.endTs * 1000 : 0;
  const remaining = expiry ? Math.max(0, expiry - now) : 0;
  const mm = Math.floor(remaining / 60000);
  const ss = Math.floor((remaining % 60000) / 1000);
  const settleReady = session && remaining <= 0 && !busy;

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>Bands</h1>
          <p className="sub">
            A price-band wedge on Solana: one binary market plus an N-band AMM group, both resolved from a live SOL/USD feed on Devnet.
          </p>
        </div>
        <div className="status">
          {cfg ? (
            <>
              <div>
                <span className="k">program</span>
                <span className="v">{SHORT(cfg.programId)}</span>
              </div>
              <div>
                <span className="k">builder</span>
                <span className="v">{SHORT(cfg.builderPubkey)}</span>
              </div>
              <div>
                <span className="k">SOL</span>
                <span className="v">{cfg.builder.sol}</span>
              </div>
              <div>
                <span className="k">mUSDC</span>
                <span className="v">{cfg.builder.usdc}</span>
              </div>
            </>
          ) : (
            <span className="v">connecting…</span>
          )}
        </div>
      </header>

      {err && <div className="error">network error: {err}</div>}

      <section className="panel">
        <div className="row">
          <div>
            <label className="k">duration (min 300 s)</label>
            <select value={durationSecs} onChange={(e) => setDurationSecs(Number(e.target.value))}>
              {DURATION_OPTIONS.map((o) => (
                <option key={o.secs} value={o.secs}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="k">bands</label>
            <select value={legCount} onChange={(e) => setLegCount(Number(e.target.value))}>
              {[4, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <button className="primary" disabled={busy} onClick={() => call("/api/launch", { durationSecs, legCount })}>
            {busy ? "working…" : "Launch markets"}
          </button>
        </div>

        {session && (
          <div className="session">
            <div>
              <span className="k">binary market</span>
              <a href={`https://explorer.solana.com/account/${session.binaryPda}?cluster=devnet`} target="_blank" rel="noreferrer">
                {SHORT(session.binaryPda)}
              </a>
            </div>
            <div>
              <span className="k">group</span>
              <a href={`https://explorer.solana.com/account/${session.groupPda}?cluster=devnet`} target="_blank" rel="noreferrer">
                {SHORT(session.groupPda)}
              </a>
            </div>
            <div>
              <span className="k">expires in</span>
              <span className="mono">
                {mm}:{String(ss).padStart(2, "0")}
              </span>
            </div>
            <button disabled={!settleReady || busy} className="primary" onClick={() => call("/api/settle")}>
              Settle on-chain
            </button>
            <button className="ghost" onClick={() => call("/api/settle")}>
              settle all expired
            </button>
            <button
              className="ghost"
              onClick={() => {
                localStorage.removeItem("bands-session");
                setSession(null);
                setResult(null);
              }}
            >
              reset
            </button>
          </div>
        )}
      </section>

      {result && (
        <section className="panel">
          <h2>Last result</h2>
          {result.reference && (
            <div className="price">
              reference ${Number(result.reference.value).toFixed(2)}
              <span className="src"> via {result.reference.source}</span>
              {result.reference.fallback && <span className="warn"> — fallback, all sources failed</span>}
            </div>
          )}
          {result.bands && (
            <div className="bands">
              {result.bands.map((b, i) => (
                <div key={i} className="band">
                  {b.label}
                </div>
              ))}
            </div>
          )}
          {result.price && (
            <div className="price">
              settlement ${Number(result.price.value).toFixed(2)}
              <span className="src"> via {result.price.source}</span>
            </div>
          )}
          {result.found && (
            <div className="muted">
              found {result.found.groups} group(s) and {result.found.standaloneMarkets} standalone market(s)
              past expiry
            </div>
          )}
          <ol className="steps">
            {(result.steps || []).map((s, i) => (
              <li key={i} className={s.ok ? "ok" : "bad"}>
                <span>{s.name}</span>
                <span className="d">{s.detail || s.signature || s.marketId}</span>
                {s.signature && (
                  <a href={`https://explorer.solana.com/tx/${s.signature}?cluster=devnet`} target="_blank" rel="noreferrer">
                    tx
                  </a>
                )}
              </li>
            ))}
          </ol>
          {result.error && <div className="error">{result.error}</div>}
        </section>
      )}

      <section className="panel">
        <h2>Ledger</h2>
        {ledger.length === 0 ? (
          <div className="muted">nothing yet</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>time</th>
                <th>call</th>
                <th>ok</th>
                <th>detail</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((l, i) => (
                <tr key={i}>
                  <td className="mono">{l.at}</td>
                  <td className="mono">{l.path}</td>
                  <td className={l.ok ? "ok" : "bad"}>{l.ok ? "yes" : "no"}</td>
                  <td>{l.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>What this proves</h2>
        <ul className="why">
          <li>
            <b>Two real markets, not a mock.</b> A binary AMM market and a 4-band GroupMarket are
            created on pm-AMM <i>on Devnet</i>, both seeded by the same SOL/USD reference price.
          </li>
          <li>
            <b>Real transactions, verified.</b> Every step returns a signature; the app re-checks each
            one with <code>getSignatureStatuses</code> and reads balances back on-chain.
          </li>
          <li>
            <b>One reference price, two market shapes.</b> That is the wedge: the same price feed
            expressed as a binary bet and as a 4-way band ladder, so the same view can be traded
            at two different precisions.
          </li>
          <li>
            <b>The sponsor has no oracle.</b> The pm-AMM project ships a devnet app whose resolution is
            manual. Bands resolves from a live feed with no human step — the gap the project itself
            calls out.
          </li>
        </ul>
        <p className="muted">
          Program <code>{cfg ? cfg.programId : "…"}</code> · Devnet · builder{" "}
          <code>{cfg ? cfg.builderPubkey : "…"}</code> · this is a hackathon demo on a test cluster,
          not a product.
        </p>
      </section>
    </main>
  );
}
