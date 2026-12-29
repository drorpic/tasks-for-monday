// Draws the listing images from the panel tests' screenshots, so they only ever show made-up tasks.
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const root = new URL('..', import.meta.url).pathname
const shot = (name) => `data:image/png;base64,${readFileSync(`${root}.orca/shots/${name}.png`).toString('base64')}`
const panel = (name) => `<img src="${shot(name)}">`
const ICON = `<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f26b1d"/><stop offset="1" stop-color="#ffb03a"/></linearGradient></defs>
  <rect width="256" height="256" rx="56" fill="url(#g)"/>
  <g fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">
    <path d="M52 84l14 14 26-30M52 172l14 14 26-30M124 84h80M124 172h52"/></g></svg>`
const page = (body) => `<!doctype html><style>
  * { box-sizing: border-box; margin: 0 }
  body { width: 1600px; height: 1000px; display: flex; align-items: center; justify-content: center; gap: 56px; overflow: hidden;
    background: linear-gradient(135deg, #2b1a10, #15161a 55%); color: #f4f1ee; font: 28px/1.4 -apple-system, sans-serif }
  img { height: 880px; border-radius: 18px; box-shadow: 0 0 0 1px #ffffff26, 0 30px 80px #0009 }
  .words { width: 480px } h1 { font-size: 64px; line-height: 1.1; letter-spacing: -0.03em; margin: 28px 0 20px } svg { width: 112px }
  p { color: #c9c2bc }
</style>${body}`

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const draw = async (path, html, width = 1600, height = 1000, transparent = false) => {
  const tab = await browser.newPage({ viewport: { width, height } })
  await tab.setContent(html)
  await tab.evaluate(() => Promise.all([...document.images].map((each) => each.decode())))
  const type = path.endsWith('.jpg') ? { type: 'jpeg', quality: 90 } : { omitBackground: transparent }
  await tab.screenshot({ path: `${root}images/${path}`, ...type })
  await tab.close()
}
const words = `<div class="words">${ICON}<h1>Tasks for monday.com</h1><p>Your boards in Orca's sidebar. Unofficial.</p></div>`
await Promise.all([
  draw('icon.png', `<style>body{margin:0}svg{display:block;width:256px}</style>${ICON}`, 256, 256, true),
  draw('cover.png', page(words + panel('open-dark') + panel('calendar-dark'))),
  draw('setup.png', page(panel('boards-dark') + panel('columns-dark'))),
  draw('tasks.png', page(panel('mine-dark') + panel('group-dark'))),
  draw('calendar.png', page(panel('calendar-dark') + panel('day-dark'))),
  draw('agent.png', page(panel('open-dark') + panel('send-dark')))
])
await browser.close()
