/* RallyQueue Online — individual-player doubles rotation and leaderboard */
const CFG = window.RALLYQUEUE_CONFIG || {};
const configured = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !CFG.SUPABASE_URL.includes('PASTE_') && !CFG.SUPABASE_ANON_KEY.includes('PASTE_');
const supabaseClient = configured ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
let roomCode = new URLSearchParams(location.search).get('room')?.toUpperCase() || '';
let session = null, players = [], matches = [], matchPlayers = [], leaderboard = [], channel = null, adminUser = null, toastTimer;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3200);}
function connection(ok){$('connection').textContent=ok?'● Live updates connected':'● Offline / not connected';$('connection').className='connection '+(ok?'online':'offline');}
function setTab(tab){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));$('playerPanel').classList.toggle('hidden',tab!=='player');$('adminPanel').classList.toggle('hidden',tab!=='admin');$('courtsPanel').classList.toggle('hidden',tab!=='player');$('leaderboardPanel').classList.add('hidden');}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
function configCheck(){if(!configured){$('setupNotice').classList.remove('hidden');connection(false);$('loadRoom').disabled=true;$('joinQueue').disabled=true;return false;}return true;}
async function createRoom(){
  if(!configCheck())return;if(!adminUser){toast('Please sign in with the admin account first.');return;}
  const button=$('createRoom');button.disabled=true;
  try{const roomName=$('newSessionName').value.trim()||'Badminton Club Session';const {data,error}=await supabaseClient.rpc('rq_create_room',{p_session_name:roomName});if(error)throw error;
    $('newSessionName').value='';toast('Room created: '+data.room_code);await loadRoom(data.room_code);
  }catch(e){console.error(e);toast(e.message||'Could not create room.');}finally{button.disabled=false;}
}
$('createRoom')?.addEventListener('click',createRoom);
async function loadRoom(code){
  if(!configCheck())return;const clean=(code||'').trim().toUpperCase();if(!clean){toast('Enter a room code first.');return;}
  try{const {data,error}=await supabaseClient.from('rq_sessions').select('*').eq('room_code',clean).eq('is_active',true).maybeSingle();if(error)throw error;if(!data)throw new Error('Room code not found or session is closed.');
    session=data;roomCode=data.room_code;$('roomCode').value=roomCode;$('sessionName').textContent=data.session_name;$('sessionMeta').textContent='Automatic doubles · 4 players per match';$('roomLabel').textContent=roomCode;$('sessionInfo').classList.remove('hidden');$('adminSessionName').textContent=session.session_name;$('adminRoomCode').textContent='Room '+roomCode;
    history.replaceState(null,'',`${location.pathname}?room=${encodeURIComponent(roomCode)}`);await refresh();subscribe();toast('Connected to '+data.session_name);
  }catch(e){console.error(e);toast(e.message||'Could not load room.');}
}
async function refresh(){
  if(!session)return;
  const [p,m,mp]=await Promise.all([
    supabaseClient.from('rq_session_players').select('*').eq('session_id',session.id).order('queue_order'),
    supabaseClient.from('rq_matches').select('*').eq('session_id',session.id).order('started_at',{ascending:false}).limit(100),
    supabaseClient.from('rq_match_players').select('*')
  ]);
  const err=p.error||m.error||mp.error;if(err){console.error('Refresh error:',err);toast('Could not refresh: '+err.message);return;}
  players=p.data||[];matches=m.data||[];matchPlayers=mp.data||[];if(adminUser){const {data:lb,error:lbError}=await supabaseClient.rpc('rq_get_leaderboard',{p_room_code:roomCode});if(lbError){console.error(lbError);leaderboard=[];}else leaderboard=lb||[];}else leaderboard=[];renderAll();
}
function subscribe(){if(channel)supabaseClient.removeChannel(channel);channel=supabaseClient.channel('rallyqueue-'+session.id)
  .on('postgres_changes',{event:'*',schema:'public',table:'rq_session_players',filter:`session_id=eq.${session.id}`},refresh)
  .on('postgres_changes',{event:'*',schema:'public',table:'rq_matches',filter:`session_id=eq.${session.id}`},refresh)
  .on('postgres_changes',{event:'*',schema:'public',table:'rq_match_players'},refresh)
  .subscribe(status=>connection(status==='SUBSCRIBED'));
}
const waiting=()=>players.filter(p=>p.status==='waiting').sort((a,b)=>a.queue_order-b.queue_order);
const playingPlayers=()=>players.filter(p=>p.status==='playing');
function playersForMatch(matchId){return matchPlayers.filter(x=>x.match_id===matchId).map(x=>({...x,player:players.find(p=>p.id===x.player_id)}));}
function matchTeams(matchId){const list=playersForMatch(matchId);return [list.filter(x=>x.team_number===1),list.filter(x=>x.team_number===2)];}
function playerList(list){return list.map(x=>{const p=x.player||players.find(y=>y.id===x.player_id);return `${esc(p?.player_name||'Player')} <small class=\"rank-inline\">(${esc(p?.skill_rank||'Beginner')})</small>`;}).join(' + ');}
function courtMarkup(n,admin=false){
  const match=matches.find(m=>m.court_number===n&&m.status==='playing');
  if(!match)return `<article class="court"><div class="court-top"><b>Court ${n}</b><span class="status">● AVAILABLE</span></div><div class="court-empty"><b>Ready for a match</b>Four waiting players will be paired automatically.</div>${admin?`<div class="court-actions"><button class="btn primary" onclick="startDoublesMatch(${n})">＋ Start next doubles</button></div>`:''}</article>`;
  const [a,b]=matchTeams(match.id);
  return `<article class="court"><div class="court-top"><b>Court ${n}</b><span class="status busy">● IN PLAY</span></div><div class="sides"><div class="side"><small>TEAM A</small>${playerList(a)}</div><div class="side"><small>TEAM B</small>${playerList(b)}</div></div><div class="muted">Doubles · Started ${new Date(match.started_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}</div>${admin?`<div class="score-entry"><label>Final score</label><div class="score-inputs"><input id="scoreA-${match.id}" type="number" min="0" max="999" placeholder="A"><b>–</b><input id="scoreB-${match.id}" type="number" min="0" max="999" placeholder="B"></div><button class="btn primary full" onclick="recordScore('${match.id}')">Save score & rotate players</button></div>`:''}</article>`;
}
function queueMarkup(list){if(!list.length)return '<div class="empty">No players waiting.</div>';return list.map((p,i)=>`<div class="queue-item"><span class="number">${String(i+1).padStart(2,'0')}</span><span class="avatar">${esc(p.player_name.slice(0,2).toUpperCase())}</span><span class="q-info"><b>${esc(p.player_name)}</b><small>${esc(p.skill_rank||'Beginner')} · ${p.status==='playing'?'Currently playing':'Waiting for next match'}</small></span><span class="tag">${p.status==='playing'?'PLAYING':'WAITING'}</span></div>`).join('');}
function renderLeaderboard(){
  $('adminLeaderboardBody').innerHTML=leaderboard.length?leaderboard.map((p,i)=>`<tr><td class="rank">${String(i+1).padStart(2,'0')}</td><td class="player-name">${esc(p.player_name)}</td><td>${p.wins}–${p.losses}</td><td class="winrate">${Number(p.win_percentage).toFixed(0)}%</td><td class="net ${Number(p.net_points)>0?'positive':Number(p.net_points)<0?'negative':''}">${Number(p.net_points)>0?'+':''}${p.net_points}</td></tr>`).join(''):'<tr><td colspan="5" class="empty">Player rankings will appear after registration.</td></tr>';
  $('adminLeaderboardMeta').textContent=`${matches.filter(m=>m.status==='completed'&&m.score_team1!==null).length} matches played · ${players.length} players`;
}
function renderHistory(){const done=matches.filter(m=>m.status==='completed'&&m.score_team1!==null);$('adminHistory').innerHTML=done.slice(0,20).map(m=>{const [a,b]=matchTeams(m.id);return `<div class="history-row"><span><b>Match · Court ${m.court_number}</b><br><small>${playerList(a)} (${m.score_team1}) vs ${playerList(b)} (${m.score_team2})</small></span><small>${m.finished_at?new Date(m.finished_at).toLocaleString():''}</small></div>`;}).join('')||'<div class="empty">Completed matches will appear here.</div>';}
function renderAll(){const w=waiting(),p=playingPlayers(),done=matches.filter(m=>m.status==='completed'&&m.score_team1!==null);$('queueCount').textContent=`${w.length} waiting`;$('playerQueue').innerHTML=queueMarkup(w);$('publicCourts').innerHTML=[1,2,3,4].map(n=>courtMarkup(n)).join('');$('courtSummary').textContent=`${matches.filter(m=>m.status==='playing').length} active · 4 courts`;$('adminWaiting').textContent=w.length;$('adminPlaying').textContent=p.length;$('adminCompleted').textContent=done.length;$('adminCourts').innerHTML=[1,2,3,4].map(n=>courtMarkup(n,true)).join('');$('adminQueue').innerHTML=queueMarkup(w);renderHistory();renderLeaderboard();}
async function joinQueue(){if(!session){toast('Find a session using its room code first.');return;}const name=$('playerOne').value.trim();const rank=$('playerRank').value;if(name.length<2){toast('Enter a player name (at least 2 characters).');return;}$('joinQueue').disabled=true;try{const {error}=await supabaseClient.rpc('rq_add_session_player',{p_room_code:roomCode,p_player_name:name,p_skill_rank:rank});if(error)throw error;$('playerOne').value='';$('playerRank').value='Beginner';await refresh();toast(name+' ('+rank+') added to the queue!');}catch(e){toast(e.message||'Could not join queue.');}finally{$('joinQueue').disabled=false;}}
async function startDoublesMatch(court){try{const {error}=await supabaseClient.rpc('rq_start_doubles_match',{p_room_code:roomCode,p_court:court});if(error)throw error;await refresh();toast('Four players fairly mixed by skill rank on Court '+court+'.');}catch(e){toast(e.message||'Could not start match.');}}
async function recordScore(id){const a=Number($('scoreA-'+id).value),b=Number($('scoreB-'+id).value);if($('scoreA-'+id).value===''||$('scoreB-'+id).value===''){toast('Enter both team scores.');return;}if(a===b){toast('A match cannot end in a tie.');return;}if(a<0||b<0){toast('Scores cannot be negative.');return;}try{const {error}=await supabaseClient.rpc('rq_record_doubles_score',{p_match_id:id,p_score_team1:a,p_score_team2:b});if(error)throw error;await refresh();toast('Score saved! Player rankings updated.');}catch(e){toast(e.message||'Could not save score.');}}
async function signIn(){const email=$('adminEmail').value.trim(),password=$('adminPassword').value;$('adminMessage').textContent='Signing in…';const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});if(error){$('adminMessage').textContent=error.message;return;}const {data:row,error:adminError}=await supabaseClient.from('rq_admins').select('user_id').eq('user_id',data.user.id).maybeSingle();if(adminError||!row){await supabaseClient.auth.signOut();$('adminMessage').textContent=adminError?'Admin check failed: '+adminError.message:'User ID not found in rq_admins.';return;}adminUser=data.user;$('adminLogin').classList.add('hidden');$('adminDashboard').classList.remove('hidden');$('adminMessage').textContent='';if(!session&&roomCode)await loadRoom(roomCode);else if(session)renderAll();toast('Admin signed in.');}
async function signOut(){await supabaseClient.auth.signOut();adminUser=null;$('adminLogin').classList.remove('hidden');$('adminDashboard').classList.add('hidden');$('qrArea').classList.add('hidden');}
function getPlayerUrl(){
  if(!session||!roomCode)return null;
  if(location.protocol==='file:'||location.hostname==='localhost'||location.hostname==='127.0.0.1'){
    toast('I-publish muna ang website sa public hosting para mabuksan ito ng ibang phone. Hindi gagana ang QR mula sa file:// o localhost.');
    return null;
  }
  const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('room',roomCode);return url.toString();
}
function showQr(){
  const url=getPlayerUrl();if(!url)return;
  $('qrArea').classList.remove('hidden');$('qrcode').innerHTML='';
  if(window.QRCode){
    new QRCode($('qrcode'),{text:url,width:160,height:160,colorDark:'#173b35',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});
  }else{
    const img=document.createElement('img');img.alt='QR code para sumali sa RallyQueue';img.width=160;img.height=160;img.src='https://api.qrserver.com/v1/create-qr-code/?size=160x160&data='+encodeURIComponent(url);$('qrcode').appendChild(img);
  }
  $('qrUrl').textContent=url;
  return url;
}
$('loadRoom').addEventListener('click',()=>loadRoom($('roomCode').value));$('roomCode').addEventListener('keydown',e=>{if(e.key==='Enter')loadRoom($('roomCode').value)});$('joinQueue').addEventListener('click',joinQueue);$('adminSignIn').addEventListener('click',signIn);$('signOut').addEventListener('click',signOut);$('showQr').addEventListener('click',showQr);$('copyLink').addEventListener('click',async()=>{const url=showQr();if(!url)return;try{await navigator.clipboard.writeText(url);toast('Player link copied. QR code is displayed above.');}catch(e){toast('QR code is ready. Copy the link shown above manually.');}});
if(configCheck()&&roomCode){$('roomCode').value=roomCode;loadRoom(roomCode);}
// Fallback polling: keep player/admin views updated even when Supabase Realtime
// is not enabled for the tables or a websocket connection is interrupted.
setInterval(()=>{if(session) refresh();},5000);
window.startDoublesMatch=startDoublesMatch;window.recordScore=recordScore;
