import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, addDoc, deleteDoc, query, where, collectionGroup, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// shortcut: fill these in from your Firebase console (Project settings > General > Your apps > SDK config)
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const UNLOCK_DATE = new Date('2027-12-18T00:00:00');
const unlocked = () => new Date() >= UNLOCK_DATE;
function escapeHtml(s){ return s.replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

// ---- theme ----
const html = document.documentElement;
function applyTheme(t){ html.dataset.theme=t; localStorage.setItem('theme',t); document.getElementById('themeBtn').textContent = t==='dark'?'🌙':'☀️'; }
applyTheme(localStorage.getItem('theme')||'dark');
document.getElementById('themeBtn').addEventListener('click',()=>applyTheme(html.dataset.theme==='dark'?'light':'dark'));

// ---- shared profile link: ?u=<uid> skips login, shows read-only profile ----
const sharedUid = new URLSearchParams(location.search).get('u');
if(sharedUid){
  document.getElementById('loginOverlay').style.display='none';
  document.getElementById('hub').style.display='none';
  document.getElementById('fab').style.display='none';
  showView('profile');
  loadProfileView(sharedUid);
}

// ---- auth ----
const loginOverlay = document.getElementById('loginOverlay');
const ageOverlay = document.getElementById('ageOverlay');
const userBar = document.getElementById('userBar');
let currentUser = null, myGoalsUnsub = null;
let myGoals = [];

document.getElementById('googleBtn').addEventListener('click',()=>{
  signInWithPopup(auth, new GoogleAuthProvider()).catch(err=>alert('Нэвтрэхэд алдаа гарлаа: '+err.message));
});
document.getElementById('signOutBtn').addEventListener('click',()=>signOut(auth));

onAuthStateChanged(auth, async user=>{
  currentUser = user;
  if(myGoalsUnsub) myGoalsUnsub();
  if(!user){
    if(!sharedUid) loginOverlay.style.display='flex';
    userBar.style.display='none';
    return;
  }
  if(sharedUid) return; // viewing someone else's shared link, don't touch own session UI
  loginOverlay.style.display='none';
  userBar.style.display='flex';
  document.getElementById('userPhoto').src = user.photoURL || '';
  document.getElementById('userName').textContent = user.displayName || user.email;
  document.getElementById('fab').style.display='block';

  const profRef = doc(db,'profiles',user.uid);
  const snap = await getDoc(profRef);
  if(!snap.exists() || snap.data().age == null){
    await setDoc(profRef, {
      name: user.displayName || user.email, photoURL: user.photoURL || '',
      age: snap.exists() ? snap.data().age ?? null : null,
      publicCount: snap.exists() ? (snap.data().publicCount||0) : 0,
      privateCount: snap.exists() ? (snap.data().privateCount||0) : 0
    }, { merge:true });
    ageOverlay.style.display='flex';
  }
  subscribeMyGoals(user.uid);
});

document.getElementById('ageBtn').addEventListener('click', async ()=>{
  const age = parseInt(document.getElementById('ageInput').value,10);
  if(!age || age<1){ alert('Насаа зөв оруулна уу.'); return; }
  await setDoc(doc(db,'profiles',currentUser.uid), { age }, { merge:true });
  ageOverlay.style.display='none';
});

// ---- view switching ----
const views = ['home','browse','analytics','profile'];
function showView(name){
  views.forEach(v=>document.getElementById('view-'+v).classList.toggle('active', v===name));
  document.querySelectorAll('.hub button[data-view]').forEach(b=>b.classList.toggle('active', b.dataset.view===name));
  document.getElementById('fab').style.display = (name==='home' && currentUser && !sharedUid) ? 'block' : 'none';
  if(name==='analytics') renderAnalytics();
  if(name==='browse') subscribeBrowse();
}
document.querySelectorAll('.hub button[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));

// ---- add goal modal ----
const addOverlay = document.getElementById('addOverlay');
document.getElementById('fab').addEventListener('click',()=>{
  document.getElementById('goalText').value='';
  document.querySelectorAll('#goalVis button').forEach(b=>b.classList.toggle('on', b.dataset.val==='private'));
  goalVisVal = 'private';
  addOverlay.style.display='flex';
});
document.getElementById('goalCancelBtn').addEventListener('click',()=>addOverlay.style.display='none');
let goalVisVal = 'private';
document.querySelectorAll('#goalVis button').forEach(b=>b.addEventListener('click',()=>{
  document.querySelectorAll('#goalVis button').forEach(x=>x.classList.remove('on'));
  b.classList.add('on');
  goalVisVal = b.dataset.val;
}));
document.getElementById('goalSaveBtn').addEventListener('click', async ()=>{
  const text = document.getElementById('goalText').value.trim();
  if(!text){ alert('Зорилгоо бичнэ үү.'); return; }
  await addDoc(collection(db,'profiles',currentUser.uid,'goals'), {
    text, done:false, visibility:goalVisVal, createdAt: serverTimestamp()
  });
  addOverlay.style.display='none';
});

// ---- counts helper ----
async function syncCounts(){
  const pub = myGoals.filter(g=>g.visibility==='public').length;
  const priv = myGoals.filter(g=>g.visibility==='private').length;
  await updateDoc(doc(db,'profiles',currentUser.uid), { publicCount:pub, privateCount:priv });
}

// ---- home: my goals (live) ----
function subscribeMyGoals(uid){
  myGoalsUnsub = onSnapshot(collection(db,'profiles',uid,'goals'), snap=>{
    myGoals = snap.docs.map(d=>({id:d.id, ...d.data()}));
    renderHome();
    syncCounts();
  });
}

function renderHome(){
  const box = document.getElementById('homeGoals');
  if(myGoals.length===0){ box.innerHTML = '<p class="muted">Зорилго алга байна. Доорх + товчоор нэмнэ үү.</p>'; return; }
  box.innerHTML = `<div class="card">${myGoals.map(g=>`
    <div class="goal-item">
      <input type="checkbox" class="goalCheck" data-id="${g.id}" ${g.done?'checked':''}>
      <span class="fill ${g.done?'done':''}">${escapeHtml(g.text)}</span>
      <span class="badge ${g.visibility}">${g.visibility==='public'?'Нийтийн':'Хувийн'}</span>
      <button class="btn danger goalDel" data-id="${g.id}" style="padding:4px 8px;font-size:.75rem;">✕</button>
    </div>`).join('')}</div>`;
  box.querySelectorAll('.goalCheck').forEach(cb=>cb.addEventListener('change', async ()=>{
    await updateDoc(doc(db,'profiles',currentUser.uid,'goals',cb.dataset.id), { done: cb.checked });
  }));
  box.querySelectorAll('.goalDel').forEach(btn=>btn.addEventListener('click', async ()=>{
    if(!confirm('Энэ зорилгыг устгах уу?')) return;
    await deleteDoc(doc(db,'profiles',currentUser.uid,'goals',btn.dataset.id));
  }));
}

document.getElementById('shareBtn').addEventListener('click',()=>{
  if(!currentUser) return;
  const url = location.origin + location.pathname + '?u=' + currentUser.uid;
  const out = document.getElementById('shareOut');
  out.style.display='block';
  out.textContent = url;
  navigator.clipboard && navigator.clipboard.writeText(url).catch(()=>{});
});

// ---- browse: all public goals across users ----
let browseUnsub = null, browseStarted = false;
function subscribeBrowse(){
  if(browseStarted) return;
  browseStarted = true;
  const q = query(collectionGroup(db,'goals'), where('visibility','==','public'));
  browseUnsub = onSnapshot(q, async snap=>{
    const rows = [];
    for(const d of snap.docs){
      const ownerUid = d.ref.parent.parent.id;
      rows.push({ id:d.id, ownerUid, ...d.data() });
    }
    renderBrowse(rows);
  });
}

async function renderBrowse(rows){
  const box = document.getElementById('browseGoals');
  if(rows.length===0){ box.innerHTML = '<p class="muted">Одоогоор нийтийн зорилго алга.</p>'; return; }
  const ownerIds = [...new Set(rows.map(r=>r.ownerUid))];
  const names = {};
  await Promise.all(ownerIds.map(async uid=>{
    const s = await getDoc(doc(db,'profiles',uid));
    names[uid] = s.exists() ? s.data().name : uid;
  }));
  box.innerHTML = rows.map(g=>`
    <div class="goal-item" style="cursor:pointer;" data-uid="${g.ownerUid}">
      <span class="fill ${g.done?'done':''}">${escapeHtml(g.text)}</span>
      <span class="muted">— ${escapeHtml(names[g.ownerUid]||'')}</span>
    </div>`).join('');
  box.querySelectorAll('[data-uid]').forEach(el=>el.addEventListener('click',()=>{
    location.search = '?u='+el.dataset.uid;
  }));
}

// ---- shared profile view ----
async function loadProfileView(uid){
  const profSnap = await getDoc(doc(db,'profiles',uid));
  if(!profSnap.exists()){ document.getElementById('pName').textContent='Хэрэглэгч олдсонгүй'; return; }
  const p = profSnap.data();
  document.getElementById('pPhoto').src = p.photoURL || '';
  document.getElementById('pName').textContent = p.name || '';
  document.getElementById('pAge').textContent = p.age ? (p.age+' настай') : '';
  document.getElementById('pPublicCount').textContent = (p.publicCount||0)+' нийтийн';
  document.getElementById('pPrivateCount').textContent = (p.privateCount||0)+' хувийн';

  onSnapshot(query(collection(db,'profiles',uid,'goals'), where('visibility','==','public')), snap=>{
    const box = document.getElementById('pGoals');
    if(snap.empty){ box.innerHTML = '<p class="muted">Нийтийн зорилго алга байна.</p>'; return; }
    box.innerHTML = `<div class="card">${snap.docs.map(d=>{
      const g = d.data();
      return `<div class="goal-item"><span class="fill ${g.done?'done':''}">${escapeHtml(g.text)}</span></div>`;
    }).join('')}</div>`;
  });
}

// ---- analytics ----
function renderAnalytics(){
  const box = document.getElementById('analyticsBox');
  const navBtn = document.getElementById('navAnalytics');
  if(!unlocked()){
    navBtn.classList.add('disabled');
    const days = Math.ceil((UNLOCK_DATE-new Date())/86400000);
    box.innerHTML = `<div class="card lock"><h2>🔒 Шинжилгээ 2027.12.18-нд нээгдэнэ</h2><p>${days} өдөр үлдлээ.</p></div>`;
    return;
  }
  navBtn.classList.remove('disabled');
  const total = myGoals.length;
  const done = myGoals.filter(g=>g.done).length;
  const pct = total? Math.round(done/total*100):0;
  box.innerHTML = `<div class="card">
    <h2>📊 2027 оны дүгнэлт</h2>
    <div class="stat"><span>Нийт зорилго</span><span>${total}</span></div>
    <div class="stat"><span>Биелсэн</span><span>${done} (${pct}%)</span></div>
  </div>`;
}
