// Runs on the builder's site. The conversation and contact form stay inside
// the Planstead frame, including its storage, styles, and API requests.
;(() => {
  const url = new URL(document.currentScript.src)
  const site = url.searchParams.get('site')
  const id = 'planstead-chat-' + site
  if (document.getElementById(id)) return

  const host = document.createElement('div')
  host.id = id
  const root = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = `
    :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483600; }
    button {
      display: flex; align-items: center; gap: 10px; padding: 16px 21px; border: 0;
      color: white; background: #194437; font: 600 15px/1.3 system-ui,sans-serif;
      cursor: pointer; border-radius: 32px; box-shadow: 0 6px 24px #122c2440;
    }
    button:focus-visible { outline: 3px solid #ab784a; outline-offset: 3px; }
    button::before {
      content: ""; width: 16px; height: 13px; border: 2px solid currentColor;
      border-radius: 6px 6px 6px 1px;
    }
    iframe {
      display: block; width: min(410px, 100vw - 40px); height: min(680px, 100vh - 40px);
      height: min(680px, 100dvh - 40px); background: white; border-radius: 20px;
      border: none; box-shadow: 0 12px 60px #122c2440, 0 0 0 1px #122c241a;
    }
    [hidden] { display: none; }
    @media (max-width: 480px) {
      :host { bottom: 12px; right: 12px; }
      iframe { width: calc(100vw - 24px); height: calc(100dvh - 24px); }
    }
  `
  const button = document.createElement('button')
  button.textContent = 'Ask about homes'
  button.type = 'button'
  button.setAttribute('aria-expanded', 'false')
  const frame = document.createElement('iframe')
  frame.title = 'Planstead buyer chat'
  frame.hidden = true
  frame.referrerPolicy = 'no-referrer'
  function toggle(open) {
    if (open && !frame.hasAttribute('src')) frame.src = url.origin + '/widget/' + site
    frame.hidden = !open
    button.hidden = open
    button.setAttribute('aria-expanded', String(open))
    if (open) frame.focus()
    else button.focus()
  }
  button.addEventListener('click', () => toggle(true))
  window.addEventListener('message', event => {
    if (event.origin === url.origin && event.source === frame.contentWindow && event.data?.type === 'planstead:close') {
      toggle(false)
    }
  })
  root.append(style, button, frame)
  document.body.append(host)
})()
