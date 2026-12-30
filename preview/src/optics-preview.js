// Keep the scan, ranking, SVG frames and width comparison in the bundled app.
// This adapter only replaces the native capture UX for the local preview.
export function previewOptics(workspace, sample, close) {
  const doc = workspace.document
  const bi = workspace.HairLocale.choose
  if (sample && !workspace.receiveNativeScan(sample)) throw Error('Invalid optical scan fixture')
  const panel = doc.querySelector('section.optics')
  const select = panel.querySelector('select')
  const status = panel.querySelector(':scope > p')
  if (!select || !status) throw Error('Missing optical measurements')
  status.textContent = status.textContent.replace(/^[^·]+/,sample ? bi('示例测量 ','Demo scan ') : bi('最近的示例记录 ','Last demo scan '))
  const back = panel.querySelector('.opt-action:last-child')
  if (back) {
    back.textContent = bi('返回眼镜搭配','Back to Eyewear')
    back.onclick = close
  }

  // Drive the app's own style select with the same glass menu as hair length.
  const label = doc.createElement('label')
  const slot = doc.createElement('div')
  label.hidden = true
  label.dataset.menuId = 'optical-style-menu'
  select.id = 'optical-style'
  select.replaceWith(label, slot)
  label.append(select.getAttribute('aria-label'), select)
  workspace.createHairPickers(label, slot).refresh()
  const button = slot.querySelector('button')
  // The name stays in the accessible label; the pill displays the chosen style.
  button.firstChild.remove()
}
