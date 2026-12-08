import { Link } from '@tanstack/react-router'

/** The desk's own preferences: nothing of the graph. */
export function Settings() {
  return (
    <main>
      <label>
        Dense lists <input type="checkbox" />
      </label>
      <Link to="/">Back to the overview</Link>
    </main>
  )
}
