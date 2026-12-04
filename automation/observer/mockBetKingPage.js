// A stand-in for the BetKing virtuals page, built from the owner's video: five league tabs (the open one shows its clock),
// week chips + the list icon, the betting panel ("POPULAR More Markets ..."), and the Standings | Results window.
const { LEAGUES } = require('./leagues');
const TITLES = { epl: 'Kings League', laliga: 'Kings Liga', champions: 'Kings Champions', seriea: 'Kings Italiano' };
const TAB_NAMES = ['KINGS LEAGUE', 'KINGS LIGA', 'KINGS CHAMPIONS', 'KINGS ITALIANO', 'KINGS BUNDLIGA'];
const ORDER = ['epl', 'laliga', 'champions', 'seriea', 'bundesliga'];

function resultsHtml(league, idBase) {
  let out = '';
  for (let w = 0; w < 10; w += 1) {
    const week = 38 - w;
    let rows = '';
    for (let i = 0; i < league.perRound; i += 1) rows += `<div class="row"><span>${i + 1}</span><span>${league.teams[(2 * i) % league.teams.length]} - ${league.teams[(2 * i + 1) % league.teams.length]}</span><span>0 - 1</span><span>${i % 3} - ${(i + w) % 4}</span></div>`;
    out += `<div class="card"><div class="head"><span>League: ${idBase + 1}</span><span>Week ${week}</span><span>HT</span><span>FT</span></div><div class="clock">18:${10 + w}</div>${rows}</div>`;
  }
  return out;
}

function build({ inlineNav = false, headerOutside = false, delayMs = 0, errorUntilRefresh = false, strictClicks = false, ghostWindow = false } = {}) {
  const data = {};
  for (const league of LEAGUES) data[league.key] = { title: TITLES[league.key], results: resultsHtml(league, 5500 + league.key.length) };
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>
  body{font-family:sans-serif;margin:0} .tabs{display:flex} .tabs div{padding:8px;border:1px solid #ccc}
  #win{display:none;position:fixed;top:60px;left:0;right:0;bottom:0;background:#fff;z-index:5;flex-direction:column}
  #win.open{display:flex} #lst{overflow-y:auto;height:420px} .row,.head{display:flex;gap:10px} .card{margin:6px 0}
  </style></head><body>${strictClicks ? '<div id="cover" style="position:fixed;inset:0;z-index:99"></div><script>setTimeout(()=>document.getElementById("cover").remove(),2500)</script>' : ''}<div id="app">
  <div class="top">BetKing <span>0.00</span></div>
  <div class="tabs" id="tabs"></div>
  <div class="chips"><span>Week 5</span><span>Week 6</span><button data-testid="standings-button" onclick="openWin(event)">≡</button></div>
  ${inlineNav ? '<div class="inlinenav"><span>Standings</span><span>Results</span></div>' : ''}
  <div class="betting"><div>POPULAR More Markets</div><div>1X2 Double Chance O/U 2.5 GG/NG</div><div>All Fixtures this round</div><div>FT EVE 1 - 0 NEW 78'</div><div>Week 5 1X2 1 X 2 BRE - FUL 1.96 3.26 4.26</div></div>
  ${ghostWindow ? '<div id="ghost" style="position:fixed;left:-3000px;top:80px;width:420px;height:300px"><b>Kings League</b><div><span>Standings</span> <span>Results</span></div><div>Team P W D L GF GA GD PTS Form. Nothing has been loaded in this closed drawer yet, so it holds no rounds at all, only its frame.</div></div>' : ''}<div id="win"><div id="wh">${headerOutside ? '' : '<b id="title">Kings League</b>'}<button id="x" onclick="closeWin()">X</button></div>
    <div class="wtabs"><span id="tS" onclick="show('S')">Standings</span><span id="tR" onclick="show('R')">Results</span></div>
    <div id="lst"></div></div></div>
  <script>
  const DATA=${JSON.stringify(data)}, NAMES=${JSON.stringify(TAB_NAMES)}, ORDER=${JSON.stringify(ORDER)};
  let cur=0, pane='S', broken=${errorUntilRefresh ? 'true' : 'false'};
  function draw(){ const t=document.getElementById('tabs'); t.innerHTML=''; NAMES.forEach((n,i)=>{const d=document.createElement('div'); d.setAttribute('data-testid','league-switcher-tab-'+i); d.textContent = i===cur ? '02:15' : n; d.onclick=(ev)=>{ if(${strictClicks ? 'true' : 'false'} && !ev.isTrusted) return; cur=i; closeWin(); draw();}; t.appendChild(d);}); }
  function show(p){ pane=p; const L=document.getElementById('lst'); const key=ORDER[cur]; const t=document.getElementById('title'); if(t) t.textContent=(DATA[key]||{title:'Kings Bundliga'}).title; if(p==='S'){ L.innerHTML='<div>Team P W D L GF GA GD PTS</div>'; return; } if(broken){ L.innerHTML='<div>We\u2019ve encountered an issue loading data, please try refreshing the page.</div><button onclick="broken=false; show(&quot;R&quot;)">REFRESH PAGE</button>'; return; } L.innerHTML='<div class="sk">&nbsp;</div>'; const fill=()=>{ if(pane==='R') L.innerHTML=((DATA[key]||{results:''}).results); }; ${delayMs} ? setTimeout(fill, ${delayMs}) : fill(); }
  function openWin(e){ if(${strictClicks ? 'true' : 'false'} && e && !e.isTrusted) broken=true; else if(${strictClicks ? 'true' : 'false'}) broken=false; document.getElementById('win').classList.add('open'); show('S'); }
  function closeWin(){ document.getElementById('win').classList.remove('open'); }
  document.addEventListener('keydown',e=>{ if(e.key==='Escape') closeWin(); });
  draw();
  </script></body></html>`;
}
module.exports = { build };
