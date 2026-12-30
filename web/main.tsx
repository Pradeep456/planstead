import { createRoot } from 'react-dom/client'
import { useEffect } from 'react'
import { Home, SignIn } from './Home'
import { Dashboard } from './Dashboard'
import { Buyer, SalesFloor } from './Showroom'
import { ChatFrame } from './Chat'
import { Brand } from './ui'
import './styles.css'
import './home.css'
import './portal.css'
import './chat.css'

function App() {
  const path = location.pathname.replace(/\/+$/, '') || '/'
  const parts = path.split('/').slice(1)
  const demo = parts[0] === 'demo'
  if (demo) parts.shift()
  const [page, id] = parts
  useEffect(() => {
    if (location.hash) {
      const target = document.getElementById(location.hash.slice(1))
      target?.scrollIntoView({ behavior: 'instant' })
    }
  }, [])
  if (path === '/') return <Home/>
  if (path === '/signin' || path === '/signup') return <SignIn signup={path === '/signup'}/>
  if (path === '/demo') return <SalesFloor demo/>
  if (parts.length === 1 && (page === 'workspace' || page === 'app')) return <Dashboard demo={demo}/>
  if (parts.length === 2 && id) {
    if (page === 'showroom') return <SalesFloor demo={demo} id={id}/>
    if (page === 's' && !demo) return <Buyer token={id}/>
    if (page === 'widget' && !demo) return <ChatFrame token={id}/>
  }
  return <div className="wait"><Brand/><h1>Page unavailable</h1><a href="/" className="btn">Back to home</a></div>
}

createRoot(document.getElementById('root')!).render(<App/>)
