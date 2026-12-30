import { useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, Box, Check, ChevronLeft, ChevronRight, FileUp, Menu, QrCode, X } from 'lucide-react'
import { firstPlanPrice, additionalPlanPrice, monthlyPrice, monthlyQuestions, sampleName } from '../shared.ts'
import { api, useAction } from './api'
import { Alert, Brand, formatArea } from './ui'
import samples from '../showroom/heights.json'

const rooms = [
  { id: 'living', title: 'Living room', alt: 'Sunlit living room with wood paneling and a stone coffee table' },
  { id: 'kitchen', title: 'Kitchen', alt: 'A stone kitchen island and oak cabinets beside the garden' },
  { id: 'bedroom', title: 'Bedroom', alt: 'Warm primary bedroom with floor-to-ceiling windows' }
]

function Hero({ signedIn }: { signedIn: boolean }) {
  const [menu, setMenu] = useState(false)
  const [index, setIndex] = useState(0)
  const room = rooms[index]
  return <header className="hero">
    <div className="hero-photo">
      <img key={room.id} src={'/images/' + room.id + '.webp'} alt={room.alt} fetchPriority="high"/>
    </div>
    <div className="wrap">
      <div className="main-nav">
        <Brand/>
        <nav id="links" aria-label="Main" className={menu ? 'open' : ''} onClick={() => setMenu(false)}>
          <a href="#how">How it works</a>
          <a href="/demo">Showroom</a>
          <a href="#pricing">Pricing</a>
          {!signedIn && <a className="small-only" href="/signup">Get started <ArrowUpRight/></a>}
        </nav>
        <div className="nav-account">
          {signedIn ? <a href="/workspace">Dashboard <ArrowUpRight size={16}/></a> : <>
            <a href="/signin">Builder login</a>
            <a href="/signup" className="btn light">Get started <ArrowUpRight/></a>
          </>}
          <button aria-label={menu ? 'Close menu' : 'Open menu'} className="icon small-only"
            aria-controls="links" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {menu ? <X/> : <Menu/>}
          </button>
        </div>
      </div>
      <div className="hero-main">
        <div className="eyebrow">3D tours for homebuilders</div>
        <h1>Turn floor plans into<br/><em>walkable homes.</em></h1>
        <p>Let buyers explore a furnished home in 3D, then take their favorite plans home with a personal QR code.</p>
        <div className="hero-actions">
          <a className="btn light" href="/demo?tour=26"><Box/>Explore a 3D tour</a>
          <a className="btn glass" href={signedIn ? '/workspace' : '/signup'}>Upload a plan <ArrowUpRight/></a>
        </div>
      </div>
      <div className="scene-controls" aria-label="Interior illustrations">
        <span aria-live="polite">{room.title} concept</span>
        <div className="room-progress">
          {rooms.map((item, n) => <button key={item.id} aria-label={'Show ' + item.title}
            aria-pressed={n === index} onClick={() => setIndex(n)}/>)}
        </div>
        <button aria-label="Previous interior" className="icon" onClick={() => setIndex((index + rooms.length - 1) % rooms.length)}>
          <ChevronLeft/>
        </button>
        <button aria-label="Next interior" className="icon" onClick={() => setIndex((index + 1) % rooms.length)}>
          <ChevronRight/>
        </button>
      </div>
    </div>
  </header>
}

function Samples() {
  return <section className="wrap samples">
    <div className="sample-heading">
      <div>
        <div className="eyebrow">Sample showroom</div>
        <h2>Step inside {sampleName}</h2>
      </div>
      <a className="link-btn" href="/demo">View all 7 floor plans <ArrowUpRight/></a>
    </div>
    <div className="sample-grid">
      {samples.filter(plan => [25, 26, 27].includes(plan.page)).map(plan =>
        <a key={plan.asset} className="sample" href={'/demo?tour=' + plan.page}>
          <div className="sample-image">
            <img src={'/images/' + plan.asset + '.webp'} alt={'Furnished ' + plan.name} loading="lazy"/>
            <span><Box/>3D tour</span>
          </div>
          <div className="row spread">
            <div>
              <h3>{plan.name}</h3>
              <p>{formatArea(plan.sqft)} · {plan.beds} bed · {plan.baths} bath</p>
            </div>
            <span className="icon"><ArrowUpRight/></span>
          </div>
        </a>)}
    </div>
  </section>
}

function Process() {
  const [empty, setEmpty] = useState(false)
  return <section className="process" id="how">
    <div className="wrap">
      <div className="cutaway">
        <img loading="lazy" alt={sampleName + ' Flat 6 ' + (empty ? 'empty shell' : 'furnished model')}
          src={empty ? '/images/shell-26.webp' : '/images/heights-26.webp'}/>
        <div className="segments">
          <button aria-pressed={empty} onClick={() => setEmpty(true)}>Empty</button>
          <button aria-pressed={!empty} onClick={() => setEmpty(false)}>Furnished</button>
        </div>
      </div>
      <div className="steps">
        <div className="eyebrow">How it works</div>
        <h2>From the first visit to<br/><em>an evening at home.</em></h2>
        <div className="step">
          <FileUp/><div><h3>Send us your floor plans</h3>
            <p>Upload a PDF or share a community page. Check the rooms and dimensions Gemini reads from each drawing.</p></div>
        </div>
        <div className="step">
          <Box/><div><h3>Review the tour</h3>
            <p>Check the empty and furnished views, request changes and download your approved tour for offline viewing.</p></div>
        </div>
        <div className="step">
          <QrCode/><div><h3>Send buyers home with their picks</h3>
            <p>One scan opens a personal shortlist. Buyers can ask questions after hours from their saved plans or your website and request a visit.</p></div>
        </div>
        <a className="link-btn" href="/demo/workspace">Try the builder dashboard <ArrowUpRight/></a>
      </div>
    </div>
  </section>
}

function Pricing({ signedIn }: { signedIn: boolean }) {
  return <section className="wrap pricing" id="pricing">
    <div>
      <div className="eyebrow">Pilot pricing</div>
      <h2>Buy once per plan.<br/><em>Host by community.</em></h2>
      <p>Start with a private preview. Each plan includes every floor of the home.</p>
      <a className="btn" href={signedIn ? '/workspace' : '/signup'}>{signedIn ? 'Open dashboard' : 'Get started'} <ArrowRight/></a>
    </div>
    <div className="price">
      <h3>3D walkthrough</h3>
      <p><strong>{'$' + firstPlanPrice}</strong> for the first plan</p>
      <ul>
        <li><Check/>{'$' + additionalPlanPrice} for each additional plan in the same order</li>
        <li><Check/>Empty and furnished views</li>
        <li><Check/>One revision per plan</li>
        <li><Check/>Offline copy for every showroom</li>
      </ul>
    </div>
    <div className="price">
      <h3>Optional hosting</h3>
      <p><strong>{'$' + monthlyPrice}</strong> per community / month</p>
      <ul>
        <li><Check/>Personalized links and QR codes</li>
        <li><Check/>Side-by-side comparisons</li>
        <li><Check/>Website chat with {monthlyQuestions} answers each month</li>
        <li><Check/>Buyer inbox and visit requests</li>
      </ul>
    </div>
  </section>
}

export function Home() {
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => {
    void api<{ signedIn: boolean }>('/session').then(session => setSignedIn(session.signedIn)).catch(() => setSignedIn(false))
  }, [])
  return <div className="home">
    <Hero signedIn={signedIn}/>
    <main>
      <Samples/>
      <Process/>
      <Pricing signedIn={signedIn}/>
    </main>
    <footer>
      <div className="wrap row spread">
        <Brand/>
        <a href="/demo">Sample showroom</a>
        <a href="/demo/workspace">Builder demo</a>
        <a href={signedIn ? '/workspace' : '/signin'}>{signedIn ? 'Dashboard' : 'Sign in'} <ArrowUpRight/></a>
      </div>
    </footer>
  </div>
}

export function SignIn({ signup }: { signup: boolean }) {
  const { run, error, busy } = useAction()
  return <div className="identity">
    <div className="access">
      <Brand/>
      <main>
        <div className="eyebrow">For builders</div>
        <h1>{signup ? 'Create your account' : 'Welcome back'}</h1>
        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const fields = Object.fromEntries(new FormData(event.currentTarget))
          void run(async () => {
            await api(signup ? '/signup' : '/login', fields)
            window.location.assign('/workspace')
          })
        }}>
          {signup && <label>Company name<input name="company" autoComplete="organization" maxLength={100}
            required placeholder="Your company"/></label>}
          <label>Work email<input name="email" type="email" autoComplete="email" maxLength={254} required placeholder="name@company.com"/></label>
          <label>Password<input type="password" name="password" autoComplete={signup ? 'new-password' : 'current-password'}
            required minLength={10} maxLength={160} placeholder={signup ? 'At least 10 characters' : 'Enter your password'}/></label>
          <Alert message={error}/>
          <button className="btn" disabled={busy}>{signup ? 'Create account' : 'Sign in'}<ArrowRight/></button>
        </form>
        <p>{signup ? 'Already have an account? ' : 'New to Planstead? '}
          <a href={signup ? '/signin' : '/signup'}>{signup ? 'Sign in' : 'Create an account'}</a></p>
      </main>
      <a href="/demo/workspace" className="link-btn">Try the sample dashboard <ArrowUpRight/></a>
    </div>
    <img className="identity-photo" src={signup ? '/images/kitchen.webp' : '/images/bedroom.webp'} alt=""/>
  </div>
}
