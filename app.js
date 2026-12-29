// Loads the trails and switches between the two tabs.

const tabs = { planning, shortest };

function openTab(name) {
  if (activeTab) activeTab.close();
  endHover();
  activeTab = tabs[name];
  for (const t in tabs) {
    $(t).hidden = t !== name;
    $('tab-' + t).setAttribute('aria-selected', t === name);
  }
  history.replaceState(null, '', name === 'shortest' ? '#tab=shortest' : location.pathname + location.search);
  if (net) activeTab.open();
}
for (const t in tabs) $('tab-' + t).onclick = () => openTab(t);

let messageTimer;
function showMessage(text, time) {
  clearTimeout(messageTimer);
  $('message').textContent = text;
  $('message').hidden = !text;
  if (time) messageTimer = setTimeout(() => showMessage(''), time);
}

$('units').value = units === UNITS.metric ? 'metric' : 'imperial';
$('units').onchange = () => {
  units = UNITS[$('units').value];
  save('units', $('units').value);
  if (net) activeTab.open();
};

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { shortest.waitFor(null); shortest.setLasso(null); }
  const typing = e.target.matches('input[type=search], input[type=number]');
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !typing) { e.preventDefault(); activeTab.undo(); }
});
new ResizeObserver(() => { map.invalidateSize(); drawProfile(); }).observe($('map'));

openTab(location.hash === '#tab=shortest' ? 'shortest' : 'planning');

fetch('trails.geojson', { cache: 'no-cache' })
  .then(r => { if (!r.ok) throw new Error('error ' + r.status); return r.json(); })
  .then(geojson => {
    net = buildNetwork(readTrails(geojson));
    drawTrails();
    zoomToSegs(net.segs);
    $('key').innerHTML = [...new Set(net.segs.flatMap(s => s.types))].map(t => `<div><span class="line" style="background:${typeColor(t)}"></span> ${escapeHtml(typeName(t))}</div>`).join('');
    shortest.init();
    activeTab.open();
  })
  .catch(e => {
    console.error(e);
    showMessage(`Couldn't load the trails (${e.message}). This page has to be opened from a web server, not straight from a folder.`);
  });
