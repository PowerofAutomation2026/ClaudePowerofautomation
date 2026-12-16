import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { loadBrand } from './lib/brand'
import './styles.css'

class Boundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="crash"><div className="card">
        <h2>Something went wrong</h2>
        <p>Your saved recordings are not affected. Reload to continue.</p>
        <pre className="log">{String(this.state.err.stack ?? this.state.err.message)}</pre>
        <button className="btn primary" onClick={() => location.reload()}>Reload</button>
      </div></div>
    )
  }
}

// (Static imports on purpose: the app ships as one script, which is what `pac code push` handles most reliably.)
void loadBrand()          // public/brand/brand.json + logo files; the neutral look stays when there are none
createRoot(document.getElementById('root')!).render(<Boundary><App /></Boundary>)
