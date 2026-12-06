import SiteHeader from '../components/SiteHeader';
import { getSession } from '../lib/session';
import { getUserTransactions } from '../lib/redis';

const labels = {
  purchase: 'Store purchase', loot_box: 'Loot Box', gift_sent: 'Gift sent', gift_received: 'Gift received',
  admin_balance_adjustment: 'Balance adjustment', admin_item_grant: 'Item granted',
  admin_item_revoke: 'Item revoked', season_reward: 'Season reward', match_reward: 'Match result',
};

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try {
    const transactions = await getUserTransactions(session.user.id, 50);
    return { props: { user: session.user, transactions, loadError: false } };
  } catch (err) {
    console.error('Could not load transaction history:', err.message);
    return { props: { user: session.user, transactions: [], loadError: true } };
  }
}

export default function TransactionsPage({ user, transactions, loadError }) {
  const fmt = (value) => value ? new Date(value).toLocaleString() : 'Unknown date';
  return (
    <div className="shell">
      <SiteHeader user={user} active="transactions" />
      <p className="kicker">PLAYER ACCOUNT</p>
      <div className="section-heading"><div><h1>Transaction history</h1><p className="lede">Your latest purchases, gifts, Loot Boxes and Season rewards.</p></div><span className="count-pill">{transactions.length} / 50</span></div>
      {loadError && <div className="banner error">Transaction history is temporarily unavailable. No new purchase was made by opening this page.</div>}
      {!loadError && transactions.length === 0 && <section className="panel empty"><h2>No transactions yet</h2><p>Your Crossover purchases and rewards will appear here.</p></section>}
      {transactions.length > 0 && <section className="panel table-wrap"><table className="data-table"><thead><tr><th>Activity</th><th>Item</th><th>Points</th><th>Date</th></tr></thead><tbody>
        {transactions.map((entry) => <tr key={entry.id}><td><strong>{labels[entry.type] || 'Account activity'}</strong></td><td>{entry.itemName || (entry.game ? `${entry.game.toUpperCase()} · ${entry.result || ''}${entry.opponent ? ` vs ${entry.opponent}` : ''}` : '—')}</td><td className={entry.amount < 0 ? 'negative' : entry.amount > 0 ? 'positive' : ''}>{entry.amount > 0 ? '+' : ''}{entry.amount}</td><td><time dateTime={entry.at ? new Date(entry.at).toISOString() : undefined}>{fmt(entry.at)}</time></td></tr>)}
      </tbody></table></section>}
      <style jsx>{`.count-pill{white-space:nowrap}.data-table{width:100%;border-collapse:collapse}.data-table th,.data-table td{padding:14px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:13px}.data-table th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.08em}.data-table tr:last-child td{border-bottom:0}.positive{color:#22c55e;font-weight:800}.negative{color:#f59e0b;font-weight:800}@media(max-width:640px){.table-wrap{overflow-x:auto}.data-table{min-width:580px}}`}</style>
    </div>
  );
}
