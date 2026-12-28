// Mobiles Menü: <details> öffnet und schliesst ohne JavaScript. Hier schliesst es
// zusätzlich nach einem Klick auf einen Link (Anker scrollen sonst unter dem offenen
// Menü weiter), bei einem Klick daneben und mit Escape.
const menu = document.querySelector('.nav-menu')

if (menu) {
  const close = () => menu.removeAttribute('open')

  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) close()
  })

  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) close()
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      close()
      menu.querySelector('summary').focus()
    }
  })
}

// Anker auf ein <details> oder in eines: dieses und alle umgebenden öffnen.
const openTarget = (hash) => {
  const target = hash.length > 1 && document.getElementById(hash.slice(1))
  let details = target && target.closest('details')
  if (!details) return null
  for (; details; details = details.parentElement.closest('details')) details.open = true
  return target
}

const reveal = () => openTarget(location.hash)?.scrollIntoView()

// Beim Klick vor dem Sprung öffnen: greift auch, wenn der Anker schon in der Adresse steht.
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href^="#"]')
  if (link) openTarget(link.hash)
})
window.addEventListener('hashchange', reveal)
reveal()

// Breit zeigt das Akkordeon das Bild des offenen Eintrags daneben: Einer bleibt offen.
const tabs = document.querySelector('.tabs')

if (tabs) {
  const wide = window.matchMedia('(min-width: 800px)')
  const keepOneOpen = () => {
    if (wide.matches && !tabs.querySelector(':scope > details[open]')) {
      tabs.querySelector('details').open = true
    }
  }

  let clicked = null
  tabs.addEventListener('click', (event) => {
    const summary = event.target.closest('.tabs > details > summary')
    if (!summary) return
    if (!summary.parentElement.open) clicked = summary
    else if (wide.matches) event.preventDefault()
  })

  // Schliesst sich darüber ein Eintrag, rutscht der gewählte sonst hinter den Kopf.
  const keepInView = (summary) => {
    const headerBottom = document.querySelector('.site-header').getBoundingClientRect().bottom
    if (summary.getBoundingClientRect().top < headerBottom) summary.scrollIntoView()
  }

  tabs.querySelectorAll(':scope > details').forEach((entry) => {
    entry.addEventListener('toggle', () => {
      if (!entry.open) return
      // Ältere Browser kennen <details name> nicht und liessen mehrere Einträge offen.
      tabs.querySelectorAll(':scope > details[open]').forEach((other) => {
        if (other !== entry) other.open = false
      })
      if (clicked?.parentElement !== entry) return
      const summary = clicked
      clicked = null
      requestAnimationFrame(() => keepInView(summary))
    })
  })
  wide.addEventListener('change', keepOneOpen)
  keepOneOpen()
}
