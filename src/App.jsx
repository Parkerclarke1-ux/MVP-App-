import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Bell, BellRing, Target, TrendingUp, TrendingDown, X, Check, Clock, Trash2, ClipboardList, Activity } from 'lucide-react';

// ---------- Seed data: NBA Summer League slate ----------
const SEED_GAMES = [
  { id: 'g1', home: 'Lakers', away: 'Warriors', homeSpread: -3.5, total: 186.5, homeML: -155, awayML: +135, tip: '7:00 PM' },
  { id: 'g2', home: 'Celtics', away: 'Heat', homeSpread: -1.5, total: 181.0, homeML: -120, awayML: +100, tip: '7:30 PM' },
  { id: 'g3', home: 'Spurs', away: 'Thunder', homeSpread: 2.5, total: 192.5, homeML: +115, awayML: -135, tip: '9:00 PM' },
  { id: 'g4', home: 'Suns', away: 'Mavericks', homeSpread: -4.5, total: 188.0, homeML: -180, awayML: +155, tip: '9:30 PM' },
];

const STORAGE_KEY = 'nba-limit-orders-v1';
const drift = (v, step, digits = 1) => parseFloat((v + (Math.random() - 0.5) * step).toFixed(digits));

export default function App() {
  const [games, setGames] = useState(SEED_GAMES);
  const [orders, setOrders] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [tracker, setTracker] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('board'); // board | orders | alerts | tracker
  const [formGame, setFormGame] = useState(null);
  const [flash, setFlash] = useState(null);
  const [history, setHistory] = useState({}); // gameId -> [{t, spread, total}]
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  // ---------- Load saved state ----------
  useEffect(() => {
    (async () => {
      try {
        const saved = await window.storage.get(STORAGE_KEY);
        if (saved?.value) {
          const s = JSON.parse(saved.value);
          setOrders(s.orders || []);
          setAlerts(s.alerts || []);
          setTracker(s.tracker || []);
        }
      } catch (e) { /* first run — nothing saved yet */ }
      setLoaded(true);
    })();
  }, []);

  // ---------- Persist on change ----------
  useEffect(() => {
    if (!loaded) return;
    (async () => {
      try {
        await window.storage.set(STORAGE_KEY, JSON.stringify({ orders, alerts, tracker }));
      } catch (e) { console.error('save failed', e); }
    })();
  }, [orders, alerts, tracker, loaded]);

  // ---------- Live odds engine (simulated market) ----------
  useEffect(() => {
    const iv = setInterval(() => {
      setGames(prev => prev.map(g => ({
        ...g,
        homeSpread: drift(g.homeSpread, 0.6),
        total: drift(g.total, 0.7),
        homeML: Math.round(drift(g.homeML, 8, 0)),
        awayML: Math.round(drift(g.awayML, 8, 0)),
      })));
    }, 3000);
    return () => clearInterval(iv);
  }, []);

  // ---------- Track line history for sparkline ----------
  useEffect(() => {
    setHistory(prev => {
      const next = { ...prev };
      games.forEach(g => {
        const arr = next[g.id] ? [...next[g.id]] : [];
        arr.push({ spread: g.homeSpread, total: g.total });
        next[g.id] = arr.slice(-24);
      });
      return next;
    });
  }, [games]);

  // ---------- Matching engine ----------
  useEffect(() => {
    const now = Date.now();
    const active = ordersRef.current.filter(o => o.status === 'active');
    if (!active.length) return;

    let matchedAny = [];
    const updated = ordersRef.current.map(o => {
      if (o.status !== 'active') return o;
      if (o.expiresAt < now) return { ...o, status: 'expired' };
      const g = games.find(x => x.id === o.gameId);
      if (!g) return o;

      let hit = false, current = null;
      if (o.betType === 'spread') {
        current = o.side === 'home' ? g.homeSpread : -g.homeSpread;
        hit = current <= o.target; // fewer points to lay = better
      } else if (o.betType === 'total') {
        current = g.total;
        hit = o.side === 'over' ? current <= o.target : current >= o.target;
      } else if (o.betType === 'moneyline') {
        current = o.side === 'home' ? g.homeML : g.awayML;
        hit = current >= o.target; // higher American odds = better payout
      }

      if (hit) {
        const m = { ...o, status: 'matched', matchedAt: now, matchedLine: current };
        matchedAny.push({ order: m, game: g });
        return m;
      }
      return o;
    });

    if (matchedAny.length || updated.some((o, i) => o !== ordersRef.current[i])) {
      setOrders(updated);
    }
    if (matchedAny.length) {
      const newAlerts = matchedAny.map(({ order, game }) => ({
        id: `a${Date.now()}-${order.id}`,
        orderId: order.id,
        text: describeOrder(order, game),
        line: order.matchedLine,
        game: `${game.away} @ ${game.home}`,
        at: Date.now(),
        logged: false,
      }));
      setAlerts(prev => [...newAlerts, ...prev]);
      setFlash(newAlerts[0]);
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('Line hit your target', { body: newAlerts[0].text });
        }
      } catch (e) {}
    }
  }, [games]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [flash]);

  // ---------- Helpers ----------
  const fmtLine = (v) => (v > 0 ? `+${v}` : `${v}`);

  function describeOrder(o, g) {
    const team = o.side === 'home' ? g.home : o.side === 'away' ? g.away : null;
    if (o.betType === 'spread') return `${team} ${fmtLine(o.matchedLine ?? o.target)} — target was ${fmtLine(o.target)}`;
    if (o.betType === 'total') return `${o.side === 'over' ? 'Over' : 'Under'} ${o.matchedLine ?? o.target} — target was ${o.target}`;
    return `${team} ML ${fmtLine(o.matchedLine ?? o.target)} — target was ${fmtLine(o.target)}`;
  }

  const cancelOrder = (id) => setOrders(prev => prev.map(o => o.id === id ? { ...o, status: 'cancelled' } : o));

  const logBet = (alert, result) => {
    setTracker(prev => [{ id: `t${Date.now()}`, text: alert.text, game: alert.game, result, at: Date.now() }, ...prev]);
    setAlerts(prev => prev.map(a => a.id === alert.id ? { ...a, logged: true } : a));
  };

  const requestNotifs = () => {
    try { if (typeof Notification !== 'undefined') Notification.requestPermission(); } catch (e) {}
  };

  const activeOrders = orders.filter(o => o.status === 'active');
  const wins = tracker.filter(t => t.result === 'won').length;
  const losses = tracker.filter(t => t.result === 'lost').length;

  // ---------- Sparkline ----------
  const Spark = ({ data, field, color }) => {
    if (!data || data.length < 2) return <div className="h-8" />;
    const vals = data.map(d => d[field]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const range = max - min || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${28 - ((v - min) / range) * 24}`).join(' ');
    return (
      <svg viewBox="0 0 100 32" className="w-full h-8" preserveAspectRatio="none">
        <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  };

  // ---------- Order form ----------
  const OrderForm = ({ game, onClose }) => {
    const [betType, setBetType] = useState('spread');
    const [side, setSide] = useState('home');
    const currentFor = (bt, s) => {
      if (bt === 'spread') return s === 'home' ? game.homeSpread : -game.homeSpread;
      if (bt === 'total') return game.total;
      return s === 'home' ? game.homeML : game.awayML;
    };
    const [target, setTarget] = useState(currentFor('spread', 'home') - 1);
    const [hours, setHours] = useState(24);

    const setType = (bt) => {
      const s = bt === 'total' ? 'over' : 'home';
      setBetType(bt); setSide(s);
      const cur = currentFor(bt, s);
      setTarget(bt === 'moneyline' ? cur + 15 : bt === 'total' ? cur - 1.5 : cur - 1);
    };
    const setSideAndTarget = (s) => {
      setSide(s);
      const cur = currentFor(betType, s);
      setTarget(betType === 'moneyline' ? cur + 15 : betType === 'total' && s === 'under' ? cur + 1.5 : betType === 'total' ? cur - 1.5 : cur - 1);
    };

    const cur = currentFor(betType, side);
    const explain = betType === 'spread'
      ? `Alerts when ${side === 'home' ? game.home : game.away} spread drops to ${fmtLine(target)} or better`
      : betType === 'total'
        ? `Alerts when the total ${side === 'over' ? 'drops to' : 'rises to'} ${target} or better`
        : `Alerts when ${side === 'home' ? game.home : game.away} moneyline reaches ${fmtLine(target)} or better`;

    const submit = () => {
      const o = {
        id: `o${Date.now()}`,
        gameId: game.id,
        gameLabel: `${game.away} @ ${game.home}`,
        betType, side,
        target: parseFloat(target),
        status: 'active',
        createdAt: Date.now(),
        expiresAt: Date.now() + hours * 3600000,
      };
      setOrders(prev => [o, ...prev]);
      onClose();
      setTab('orders');
    };

    const btn = (on) => `px-3 py-2 rounded-md text-sm font-semibold transition-colors ${on ? 'bg-amber-400 text-zinc-950' : 'bg-zinc-800 text-zinc-300'}`;

    return (
      <div className="fixed inset-0 bg-black/70 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4" onClick={onClose}>
        <div className="bg-zinc-900 border border-zinc-700 rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
          <div className="flex items-start justify-between mb-4">
            <div>
              <div className="text-xs uppercase tracking-widest text-amber-400 font-semibold">New limit order</div>
              <div className="text-lg font-bold text-white mt-1">{game.away} @ {game.home}</div>
            </div>
            <button onClick={onClose} className="text-zinc-500 p-1"><X size={20} /></button>
          </div>

          <div className="mb-4">
            <div className="text-xs text-zinc-500 mb-2">Market</div>
            <div className="flex gap-2">
              <button className={btn(betType === 'spread')} onClick={() => setType('spread')}>Spread</button>
              <button className={btn(betType === 'total')} onClick={() => setType('total')}>Total</button>
              <button className={btn(betType === 'moneyline')} onClick={() => setType('moneyline')}>Moneyline</button>
            </div>
          </div>

          <div className="mb-4">
            <div className="text-xs text-zinc-500 mb-2">Side</div>
            <div className="flex gap-2">
              {betType === 'total' ? (
                <>
                  <button className={btn(side === 'over')} onClick={() => setSideAndTarget('over')}>Over</button>
                  <button className={btn(side === 'under')} onClick={() => setSideAndTarget('under')}>Under</button>
                </>
              ) : (
                <>
                  <button className={btn(side === 'home')} onClick={() => setSideAndTarget('home')}>{game.home}</button>
                  <button className={btn(side === 'away')} onClick={() => setSideAndTarget('away')}>{game.away}</button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-4">
            <div>
              <div className="text-xs text-zinc-500 mb-2">Target line</div>
              <div className="flex items-center gap-2">
                <button className="w-9 h-9 rounded-md bg-zinc-800 text-white text-lg font-bold" onClick={() => setTarget(t => parseFloat((parseFloat(t) - (betType === 'moneyline' ? 5 : 0.5)).toFixed(1)))}>−</button>
                <div className="flex-1 text-center font-mono text-xl text-white bg-zinc-800 rounded-md py-1.5">{betType === 'moneyline' || target > 0 && betType === 'spread' ? fmtLine(target) : target}</div>
                <button className="w-9 h-9 rounded-md bg-zinc-800 text-white text-lg font-bold" onClick={() => setTarget(t => parseFloat((parseFloat(t) + (betType === 'moneyline' ? 5 : 0.5)).toFixed(1)))}>+</button>
              </div>
              <div className="text-xs text-zinc-500 mt-1.5 font-mono">now: {betType === 'moneyline' ? fmtLine(cur) : betType === 'spread' ? fmtLine(cur) : cur}</div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 mb-2">Expires in</div>
              <div className="flex gap-1.5 flex-wrap">
                {[6, 24, 72].map(h => (
                  <button key={h} className={`px-3 py-2 rounded-md text-sm font-semibold ${hours === h ? 'bg-amber-400 text-zinc-950' : 'bg-zinc-800 text-zinc-300'}`} onClick={() => setHours(h)}>{h}h</button>
                ))}
              </div>
            </div>
          </div>

          <div className="text-sm text-zinc-400 bg-zinc-800/60 rounded-md px-3 py-2.5 mb-4 flex gap-2">
            <Target size={16} className="text-amber-400 shrink-0 mt-0.5" />
            <span>{explain}</span>
          </div>

          <button onClick={submit} className="w-full bg-amber-400 text-zinc-950 font-bold py-3 rounded-lg text-base active:scale-[0.99] transition-transform">
            Set alert
          </button>
        </div>
      </div>
    );
  };

  const TabBtn = ({ id, icon: Icon, label, badge }) => (
    <button onClick={() => setTab(id)} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 relative ${tab === id ? 'text-amber-400' : 'text-zinc-500'}`}>
      <Icon size={20} />
      <span className="text-[10px] font-semibold uppercase tracking-wide">{label}</span>
      {badge > 0 && <span className="absolute top-1 right-1/2 translate-x-4 bg-amber-400 text-zinc-950 text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">{badge}</span>}
    </button>
  );

  return (
    <div className="min-h-screen bg-zinc-950 text-white pb-20" style={{ fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* Match flash banner */}
      {flash && (
        <div className="fixed top-3 left-3 right-3 z-50 bg-amber-400 text-zinc-950 rounded-xl px-4 py-3 shadow-2xl flex items-center gap-3" onClick={() => { setFlash(null); setTab('alerts'); }}>
          <BellRing size={22} className="shrink-0" />
          <div className="min-w-0">
            <div className="font-bold text-sm">Line hit your target</div>
            <div className="text-xs truncate">{flash.text}</div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="px-4 pt-5 pb-3 border-b border-zinc-800/80 sticky top-0 bg-zinc-950/95 backdrop-blur z-40">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">LINE<span className="text-amber-400">WATCH</span></h1>
            <p className="text-xs text-zinc-500">Limit orders for the betting board · demo lines</p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            LIVE
          </div>
        </div>
      </header>

      <main className="px-4 pt-4 max-w-2xl mx-auto">
        {/* BOARD */}
        {tab === 'board' && (
          <div className="space-y-3">
            {games.map(g => {
              const watching = activeOrders.filter(o => o.gameId === g.id).length;
              return (
                <div key={g.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="font-bold text-base">{g.away} @ {g.home}</div>
                      <div className="text-xs text-zinc-500">Summer League · {g.tip}</div>
                    </div>
                    {watching > 0 && (
                      <div className="flex items-center gap-1 text-amber-400 text-xs font-semibold"><Bell size={13} /> {watching}</div>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 mb-3">
                    <div className="bg-zinc-800/70 rounded-lg p-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-0.5">{g.home} spread</div>
                      <div className="font-mono font-bold text-lg">{fmtLine(g.homeSpread)}</div>
                    </div>
                    <div className="bg-zinc-800/70 rounded-lg p-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-0.5">Total</div>
                      <div className="font-mono font-bold text-lg">{g.total}</div>
                    </div>
                    <div className="bg-zinc-800/70 rounded-lg p-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-0.5">ML</div>
                      <div className="font-mono font-bold text-sm leading-tight mt-1">{fmtLine(g.homeML)}<span className="text-zinc-500"> / </span>{fmtLine(g.awayML)}</div>
                    </div>
                  </div>
                  <div className="mb-3">
                    <Spark data={history[g.id]} field="spread" color="#FBBF24" />
                  </div>
                  <button onClick={() => setFormGame(g)} className="w-full bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-amber-400 font-semibold py-2.5 rounded-lg text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all">
                    <Target size={16} /> Set limit order
                  </button>
                </div>
              );
            })}
            <button onClick={requestNotifs} className="w-full text-xs text-zinc-500 py-2 underline underline-offset-2">Enable browser notifications</button>
          </div>
        )}

        {/* ORDERS */}
        {tab === 'orders' && (
          <div className="space-y-3">
            {orders.filter(o => o.status !== 'cancelled').length === 0 && (
              <div className="text-center py-16 text-zinc-500">
                <Target size={32} className="mx-auto mb-3 opacity-40" />
                <p className="text-sm">No orders yet. Pick a game on the board<br />and set your target line.</p>
              </div>
            )}
            {orders.filter(o => o.status !== 'cancelled').map(o => {
              const g = games.find(x => x.id === o.gameId);
              const statusStyle = o.status === 'active' ? 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10'
                : o.status === 'matched' ? 'text-amber-400 border-amber-400/30 bg-amber-400/10'
                : 'text-zinc-500 border-zinc-700 bg-zinc-800/40';
              return (
                <div key={o.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-bold text-sm">{o.gameLabel}</div>
                      <div className="text-sm text-zinc-400 mt-0.5">{g ? describeOrder(o, g) : ''}</div>
                      <div className="text-xs text-zinc-600 mt-1 font-mono">
                        {o.status === 'active' ? `expires ${new Date(o.expiresAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : o.status === 'matched' ? `matched ${new Date(o.matchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'expired'}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full border ${statusStyle}`}>{o.status}</span>
                      {o.status === 'active' && (
                        <button onClick={() => cancelOrder(o.id)} className="text-zinc-600 p-1"><Trash2 size={16} /></button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ALERTS */}
        {tab === 'alerts' && (
          <div className="space-y-3">
            {alerts.length === 0 && (
              <div className="text-center py-16 text-zinc-500">
                <Bell size={32} className="mx-auto mb-3 opacity-40" />
                <p className="text-sm">When a line hits one of your targets,<br />the alert lands here.</p>
              </div>
            )}
            {alerts.map(a => (
              <div key={a.id} className="bg-zinc-900 border border-amber-400/25 rounded-xl p-4">
                <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider mb-1.5">
                  <BellRing size={14} /> Target hit · {new Date(a.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </div>
                <div className="font-semibold text-sm">{a.game}</div>
                <div className="text-sm text-zinc-300 mt-0.5">{a.text}</div>
                <div className="text-xs text-zinc-500 mt-2 mb-3">Place this bet at your sportsbook, then log it to track your record.</div>
                {!a.logged ? (
                  <div className="flex gap-2">
                    <button onClick={() => logBet(a, 'pending')} className="flex-1 bg-amber-400 text-zinc-950 font-bold py-2 rounded-lg text-sm">I placed it</button>
                    <button onClick={() => logBet(a, 'skipped')} className="flex-1 bg-zinc-800 text-zinc-300 font-semibold py-2 rounded-lg text-sm">Skipped</button>
                  </div>
                ) : (
                  <div className="text-xs text-emerald-400 font-semibold flex items-center gap-1"><Check size={14} /> Logged</div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* TRACKER */}
        {tab === 'tracker' && (
          <div className="space-y-3">
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex items-center justify-around text-center">
              <div>
                <div className="font-mono font-bold text-2xl text-emerald-400">{wins}</div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">Won</div>
              </div>
              <div>
                <div className="font-mono font-bold text-2xl text-red-400">{losses}</div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">Lost</div>
              </div>
              <div>
                <div className="font-mono font-bold text-2xl text-zinc-300">{tracker.filter(t => t.result === 'pending').length}</div>
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">Pending</div>
              </div>
            </div>
            {tracker.length === 0 && (
              <div className="text-center py-12 text-zinc-500">
                <ClipboardList size={32} className="mx-auto mb-3 opacity-40" />
                <p className="text-sm">Bets you log from alerts show up here.</p>
              </div>
            )}
            {tracker.map(t => (
              <div key={t.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
                <div className="font-semibold text-sm">{t.game}</div>
                <div className="text-sm text-zinc-400 mt-0.5">{t.text}</div>
                <div className="flex items-center justify-between mt-3">
                  <span className="text-xs text-zinc-600 font-mono">{new Date(t.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
                  {t.result === 'pending' ? (
                    <div className="flex gap-2">
                      <button onClick={() => setTracker(prev => prev.map(x => x.id === t.id ? { ...x, result: 'won' } : x))} className="px-3 py-1 rounded-md bg-emerald-500/15 text-emerald-400 text-xs font-bold border border-emerald-500/30">Won</button>
                      <button onClick={() => setTracker(prev => prev.map(x => x.id === t.id ? { ...x, result: 'lost' } : x))} className="px-3 py-1 rounded-md bg-red-500/15 text-red-400 text-xs font-bold border border-red-500/30">Lost</button>
                    </div>
                  ) : (
                    <span className={`text-xs font-bold uppercase ${t.result === 'won' ? 'text-emerald-400' : t.result === 'lost' ? 'text-red-400' : 'text-zinc-500'}`}>{t.result}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Bottom nav */}
      <nav className="fixed bottom-0 left-0 right-0 bg-zinc-900/95 backdrop-blur border-t border-zinc-800 flex z-40">
        <TabBtn id="board" icon={Activity} label="Board" />
        <TabBtn id="orders" icon={Target} label="Orders" badge={activeOrders.length} />
        <TabBtn id="alerts" icon={Bell} label="Alerts" badge={alerts.filter(a => !a.logged).length} />
        <TabBtn id="tracker" icon={ClipboardList} label="Record" />
      </nav>

      {formGame && <OrderForm game={formGame} onClose={() => setFormGame(null)} />}
    </div>
  );
}
