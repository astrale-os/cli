import { Link, Outlet } from '@tanstack/react-router'

/** The desk's menu, on every screen. */
export function Desk() {
  return (
    <div>
      <nav>
        <Link to="/">Overview</Link>
        <Link to="/accounts">Accounts</Link>
        <Link to="/tickets">Tickets</Link>
        <Link to="/billing/invoices">Billing</Link>
        <Link to="/settings">Settings</Link>
      </nav>
      <Outlet />
    </div>
  )
}
