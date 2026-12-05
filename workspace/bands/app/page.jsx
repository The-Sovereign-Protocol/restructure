"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const LS_KEY = "bands.session.v1";

function fmtTime(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function TxLink({ sig, href }) {
  if (!sig) return null;
  return (
    <a
      href={href || `https://solscan.io/tx/${sig}?cluster=devnet`}
      target="_blank"
      rel="noreferrer"
      style={{ color: "#58a6ff", fontFamily: "ui-monospace, monospace", fontSize: 12 }}
    >
      {sig.slice(0, 10)}…
    </a>
  );
}

function Step({ s }) {
  return (
    <li style={{ marginBottom: 6, fontSize: 13 }}>
      <span style={{ color: s.ok ? "#3fb950" : "#f85149" }}>{s.ok ? "✓" : "✗"}</span>{" "}
      <span>{s.name}</span>
      {s.detail ? <span style={{ color: "#8b949e" }}> — {s.detail}</span> : null}
      {s.signature ? (
        <>
          {" "}
          <TxLink sig={s.signature} />
        </>
      ) : null}
    </li>
  );
}

export default function Page() {
  const [config, setConfig] = useState(null);
  const [session, setSession] = useState(null);
  const [reference, setReference] = useState(null);
  const [bands, setBands] = useState(null);
  const [launching, setLaunching] = useState(false);
  const [settling, setSettling] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now());

  // Restore an in-flight session so a reload mid-countdown does not lose it.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        setSession(s.session);
        setReference(s.reference);
        setBands(s.bands);
      }
    } catch {}
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const r = await fetch("/api/config");
      setConfig(await r.json());
    } catch (e) {
      setError(String(e.message || e));
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const persist = (sess, ref, bnds) => {
    setSession(sess);
    setReference(ref);
    setBands(bnds);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ session: sess, reference: ref, bands: bnds }));
    } catch {}
  };

  const launch = async () => {
    setLaunching(true);
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/launch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ durationSecs: 330, legCount: 4, budgetPerLegUsdc: 25 }),
      });
      const body = await r.json();
      if (!r.ok || !body.ok) {
        setError(body.error || `launch failed (${r.status})`);
        setResult(body);
        return;
      }
      persist(body.session, body.reference, body.bands);
      setResult(body);
      loadConfig();
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLaunching(false);
    }
  };

  const settle = async () => {
    if (!session) return;
    setSettling(true);
    setError(null);
    try {
      const r = await fetch("/api/settle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session, reference }),
      });
      const body = await r.json();
      if (!r.ok || !body.ok) {
        setError(body.error || `settle failed (${r.status})`);
        setResult(body);
        return;
      }
      setResult(body);
      loadConfig();
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setSettling(false);
    }
  };

  const reset = () => {
    setSession(null);
    setReference(null);
    setBands(null);
    setResult(null);
    setError(null);
    try {
      localStorage.removeItem(LS_KEY);
    } catch {}
  };

  const remaining = useMemo(() => {
    if (!session) return null;
    const ms = session.endTs * 1000 - now;
    if (ms <= 0) return { done: true, text: "expired — ready to settle" };
    const s = Math.floor(ms / 1000);
    return { done: false, text: `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` };
  }, [session, now]);

  const launchSteps = result && result.session ? result.steps : [];
  const settleSteps = result && result.oracle ? result.steps : [];

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "32px 20px 64px" }}>
      <header style={{ marginBottom: 24 }}>
        <div style={{ fontSize: 12, letterSpacing: 1, color: "#8b949e" }}>
          SOLANA DEVNET · PM-AMM · PYTH
        </div>
        <h1 style={{ margin: "6px 0 4px", fontSize: 30 }}>Bands</h1>
        <p style={{ margin: 0, color: "#8b949e", fontSize: 14, maxWidth: 640 }}>
          Multi-outcome price-band markets on pm-AMM. Launch creates a binary
          market <em>and</em> a four-band group market with real devnet
          transactions; settle reads Pyth and cascade-resolves every leg.
        </p>
      </header>

      <section
        style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
          marginBottom: 20,
        }}
      >
        <button
          onClick={launch}
          disabled={launching}
          style={btn(launching ? "#30363d" : "#238636")}
        >
          {launching ? "Launching…" : "Launch markets"}
        </button>
        <button
          onClick={settle}
          disabled={settling || !session || !remaining?.done}
          style={btn(settling || !session || !remaining?.done ? "#30363d" : "#1f6feb")}
        >
          {settling ? "Settling…" : "Settle"}
        </button>
        <button onClick={reset} style={btn("#30363d")}>
          Reset
        </button>
        {session && remaining && (
          <span style={{ color: remaining.done ? "#3fb950" : "#d29922", fontSize: 13 }}>
            {remaining.text}
          </span>
        )}
      </section>

      {error && (
        <div
          style={{
            background: "#3d1d1d",
            border: "1px solid #f85149",
            borderRadius: 6,
            padding: "10px 14px",
            marginBottom: 18,
            fontSize: 13,
            color: "#ffa198",
          }}
        >
          {error}
        </div>
      )}

      <Grid>
        <Card title="Builder wallet">
          {!config ? (
            <Muted>loading…</Muted>
          ) : config.builder?.error ? (
            <Muted>{config.builder.error}</Muted>
          ) : (
            <>
              <Row k="address" v={config.builder.wallet} mono />
              <Row k="devnet SOL" v={config.builder.sol?.toFixed(4)} />
              <Row k="mUSDC" v={config.builder.usdc} />
              <Row k="program" v={config.programId} mono />
            </>
          )}
        </Card>

        <Card title="Reference price (Pyth)">
          {!reference ? (
            <Muted>not fetched yet</Muted>
          ) : (
            <>
              <Row k="SOL/USD" v={`$${reference.value.toFixed(2)}`} />
              <Row k="confidence" v={`±${reference.conf}`} />
              <Row k="published" v={fmtTime(reference.publishTime * 1000)} />
            </>
          )}
        </Card>
      </Grid>

      {bands && (
        <Card title="Band ladder" style={{ marginTop: 16 }}>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
            {bands.map((b, i) => (
              <li key={i} style={{ marginBottom: 4 }}>
                <span style={{ color: "#8b949e", fontFamily: "ui-monospace, monospace" }}>
                  leg {i}
                </span>{" "}
                {b.label}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {session && (
        <Card title="Session" style={{ marginTop: 16 }}>
          <Row k="binary market" v={session.binaryPda} mono />
          <Row k="group" v={session.groupPda} mono />
          <Row k="legs" v={session.legPdas?.length ?? 0} />
          <Row k="expires" v={fmtTime(session.endTs * 1000)} />
        </Card>
      )}

      {result?.oracle && (
        <Card title="Settlement" style={{ marginTop: 16 }}>
          <Row
            k="oracle"
            v={`SOL $${result.oracle.price.toFixed(2)} → band ${result.oracle.winner}`}
          />
          {result.group && (
            <Row
              k="group state"
              v={`resolved=${result.group.resolved} winningLeg=${result.group.winningLeg}`}
            />
          )}
          {settleSteps.length > 0 && (
            <ul style={{ margin: "10px 0 0", paddingLeft: 20 }}>
              {settleSteps.map((s, i) => (
                <Step key={i} s={s} />
              ))}
            </ul>
          )}
        </Card>
      )}

      {launchSteps.length > 0 && (
        <Card title="Launch transactions" style={{ marginTop: 16 }}>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {launchSteps.map((s, i) => (
              <Step key={i} s={s} />
            ))}
          </ul>
        </Card>
      )}

      <footer
        style={{
          marginTop: 28,
          paddingTop: 16,
          borderTop: "1px solid #21262d",
          fontSize: 12,
          color: "#8b949e",
        }}
      >
        Devnet only. mUSDC and devnet SOL have no monetary value. Resolution uses
        Pyth Hermes off-chain; the builder key is the market authority and holds
        no stakes.
      </footer>
    </main>
  );
}

function btn(bg) {
  return {
    background: bg,
    color: "#fff",
    border: "1px solid rgba(240,246,252,0.1)",
    borderRadius: 6,
    padding: "8px 16px",
    fontSize: 14,
    cursor: "pointer",
  };
}

function Grid({ children }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
        gap: 16,
      }}
    >
      {children}
    </div>
  );
}

function Card({ title, children, style }) {
  return (
    <section
      style={{
        background: "#0d1117",
        border: "1px solid #21262d",
        borderRadius: 8,
        padding: "14px 16px",
        ...style,
      }}
    >
      <h2 style={{ margin: "0 0 10px", fontSize: 13, color: "#8b949e", fontWeight: 600 }}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ k, v, mono }) {
  return (
    <div style={{ display: "flex", gap: 10, fontSize: 13, marginBottom: 4 }}>
      <span style={{ color: "#8b949e", minWidth: 96 }}>{k}</span>
      <span
        style={{
          fontFamily: mono ? "ui-monospace, monospace" : "inherit",
          fontSize: mono ? 11 : 13,
          wordBreak: "break-all",
        }}
      >
        {v}
      </span>
    </div>
  );
}

function Muted({ children }) {
  return <div style={{ color: "#8b949e", fontSize: 13 }}>{children}</div>;
}
