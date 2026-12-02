(() => {
  const canvas = document.querySelector('#art');
  const ctx = canvas.getContext('2d', { alpha: true });
  const intro = document.querySelector('#intro');
  const begin = document.querySelector('#begin');
  const hint = document.querySelector('#hint');
  const soundButton = document.querySelector('#sound');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TIMING=Object.freeze({feedback:.15,transform:.6,reveal:1,living:10,fade:.8});
  window.TenzerInteractionTiming=TIMING;
  function touchFeedback(x,y){
    hint.classList.add('quiet');
    const pulse=document.createElement('span');pulse.className='touch-feedback';
    pulse.style.left=x+'px';pulse.style.top=y+'px';pulse.setAttribute('aria-hidden','true');
    document.querySelector('#experience').append(pulse);
    setTimeout(()=>pulse.remove(),reduced?30:TIMING.feedback*1000);
  }
  // Windows infrared touch can synthesize a right-click after a long hold.
  // Capture on the document so this also covers controls and future overlays.
  document.addEventListener('contextmenu', event => event.preventDefault(), { capture: true });
  document.addEventListener('dragstart', event => event.preventDefault(), { capture: true });
  let entries = [], ready = false;
  let w = 0, h = 0, dpr = 1, last = performance.now(), started = false;
  let audio, wind, sceneSound;
  let effectNodes=[];
  // Shared envelope and level for every character, independent of pitch.
  const CHARACTER_VOLUME = .035;
  function stopEffect(){for(const node of effectNodes){try{node.stop()}catch{}}effectNodes=[];}
  function sceneEffect(character){
    stopEffect();if(audio?.state!=='running')return;
    // Same gentle legacy timbre, one distinct and stable pitch per configured character.
    const index=entries.findIndex(entry=>entry.id===character?.id);
    chime(index<0?523.25:440*Math.pow(2,(50+index-69)/12));
  }
  const characters = [], ripples = [], scenes = [];
  let spawnCounts = [];
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  function resize() {
    w = innerWidth; h = innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(4200000 / (w*h)));
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const uniformSize=clamp(Math.min(w,h)*.13*(w/Math.max(h,1)>2.4?1.18:1),84,360);
    characters.forEach(c=>{c.size=uniformSize;c.rotation=0;});
  }

  function spawnCharacter(startY = null) {
    // Each full round includes every entry exactly once, in a random order.
    const lowestCount = Math.min(...spawnCounts);
    const candidates = entries.map((type, index) => ({ type, index }))
      .filter(({ index }) => spawnCounts[index] === lowestCount)
      .sort((a, b) => spawnCounts[a.index] - spawnCounts[b.index]);
    const leastSpawned=spawnCounts[candidates[0].index];
    const balanced=candidates.filter(candidate=>spawnCounts[candidate.index]===leastSpawned);
    const { type, index:typeIndex } = balanced[Math.floor(Math.random()*balanced.length)];
    spawnCounts[typeIndex]++;
    const wallScale = w / Math.max(h, 1) > 2.4 ? 1.18 : 1;
    const size = clamp(Math.min(w, h) * .13 * wallScale, 84, 360);
    const y = startY ?? -size * .7;
    const margin = Math.min(size * .78, w * .24);
    let x = rand(margin,w-margin);
    const nearby = characters.filter(c => c.state === 'falling' && Math.abs(c.y-y)<(c.size+size)*1.15);
    // Random sampling across the whole width avoids the old leftmost-lane tie bias.
    let clearance = -Infinity;
    for(let attempt=0;attempt<32;attempt++) {
      const candidate=rand(margin,w-margin);
      const distance=nearby.length?Math.min(...nearby.map(c=>Math.abs(c.x-candidate))):Infinity;
      if(distance>clearance){x=candidate;clearance=distance;}
      if(distance>size*1.65)break;
    }
    const character={
      ...type, x, y, size,
      vy: reduced ? 8 : rand(15, 29), drift: rand(-3, 3), phase: rand(0, Math.PI * 2),
      alpha: 0, life: 0, state: 'falling', scale: 1, rotation: 0
    };
    // Semantic hit target follows the original canvas glyph; visuals stay unchanged.
    const target=document.createElement('button');target.className='kanji-hit-target';
    target.setAttribute('aria-label',type.meaning+' '+type.glyph);target.textContent=type.glyph;
    target.onclick=event=>burst(character,event.detail?{x:event.clientX,y:event.clientY}:null);document.querySelector('#experience').append(target);
    character.hitTarget=target;characters.push(character);
  }

  function resolveCharacterSpacing() {
    const falling = characters.filter(c => c.state === 'falling');
    for (let i = 0; i < falling.length; i++) {
      for (let j = i + 1; j < falling.length; j++) {
        const a = falling[i], b = falling[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const minimumX = (a.size + b.size) * .57;
        const minimumY = (a.size + b.size) * .68;
        if (Math.abs(dx) >= minimumX || Math.abs(dy) >= minimumY) continue;
        const direction = dx === 0 ? (i % 2 ? 1 : -1) : Math.sign(dx);
        const push = (minimumX - Math.abs(dx)) * .16;
        a.x = clamp(a.x - direction * push, a.size * .58, w - a.size * .58);
        b.x = clamp(b.x + direction * push, b.size * .58, w - b.size * .58);
        if (Math.abs(b.x - a.x) < minimumX * .74) {
          const verticalNudge = (minimumY - Math.abs(dy)) * .035;
          if (a.y < b.y) b.y += verticalNudge; else a.y += verticalNudge;
        }
      }
    }
  }

  function burst(c,point=null) {
    if (c.state !== 'falling') return;
    touchFeedback(point?.x??c.x,point?.y??c.y);
    intro.classList.add('hidden');
    c.state = 'opening'; c.life = 0;
    // A second tap during the preparation phase replaces the pending reveal.
    scenes.filter(scene=>scene.life<0).forEach(scene=>{scene.max=scene.life;});
    const activeScenes = scenes.filter(scene => scene.life >= 0 && scene.life < scene.max);
    const currentScene = activeScenes[activeScenes.length - 1];
    const outgoingFadeTime = TIMING.fade;
    activeScenes.slice(0, -1).forEach(scene => { scene.max = scene.life; });
    if (currentScene) {
      // Clear the previous painting quickly so two detailed scenes never
      // remain fully visible together.
      currentScene.exitDuration = outgoingFadeTime;
      currentScene.max = Math.min(currentScene.max, currentScene.life + outgoingFadeTime);
    }
    scenes.push({
      entry: c, x: c.x, y: c.y,
      life: -(TIMING.feedback+TIMING.transform), max: TIMING.reveal+TIMING.living+TIMING.fade,
      enterDuration: TIMING.reveal, exitDuration: TIMING.fade, hue: c.hue
    });
    if(sceneSound) {sceneSound.pause();sceneSound=null;}
    sceneEffect(c);
    setTimeout(() => { if (started) spawnCharacter(); }, rand(2600,4800));
  }

  function chime(freq) {
    const now = audio.currentTime;
    [1, 1.5, 2].forEach((ratio, i) => {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'sine'; osc.frequency.value = freq * ratio;
      gain.gain.setValueAtTime(0, now + i * .06); gain.gain.linearRampToValueAtTime(CHARACTER_VOLUME / (i + 1), now + .12 + i * .06);
      gain.gain.exponentialRampToValueAtTime(.0001, now + 2.2 + i * .2);
      osc.connect(gain).connect(audio.destination); osc.start(now + i * .06); osc.stop(now + 2.5 + i * .2);
      effectNodes.push(osc);
    });
  }

  function toggleSound() {
    if (!audio) {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      wind = audio.createOscillator(); const gain = audio.createGain();
      wind.type = 'sine'; wind.frequency.value = 92; gain.gain.value = .007;
      wind.connect(gain).connect(audio.destination); wind.start();
      const current=scenes[scenes.length-1];audio.resume().then(()=>{if(current)sceneEffect(current.entry);});
      soundButton.textContent = 'Sound on'; soundButton.setAttribute('aria-pressed', 'true');
    } else {
      const on = audio.state === 'running'; (on ? audio.suspend() : audio.resume());
      if(on)stopEffect();else {const current=scenes[scenes.length-1];if(current)audio.resume().then(()=>sceneEffect(current.entry));}
      if(on && sceneSound) sceneSound.pause();
      soundButton.textContent = on ? 'Sound off' : 'Sound on'; soundButton.setAttribute('aria-pressed', String(!on));
    }
  }

  function interact(x, y) {
    let best = null, distance = Infinity;
    for (const c of characters) {
      if (c.state !== 'falling') continue;
      const d = Math.hypot(c.x - x, c.y - y);
      // Infrared wall input is less precise than a phone. Keep the visual form
      // untouched while giving every character a deliberately generous hit area.
      if (d < c.size * 1.02 && d < distance) { best = c; distance = d; }
    }
    if (best) burst(best,{x,y});
    else {touchFeedback(x,y);ripples.push({ x, y, r: 6, alpha: .28, hue: 205 });}
  }

  function drawCharacter(c, dt) {
    c.life += dt; c.phase += dt * .6;
    // These scenes own the exact enlargement/material transition of their glyph.
    if(c.state!=='falling'&&['horse','waterfall'].includes(c.behavior)){c.state='gone';return;}
    if (c.state === 'falling') {
      const edgeFade=clamp((h+c.size*.25-c.y)/(c.size*1.4),0,1);
      c.alpha = Math.min(edgeFade, c.alpha + dt * .7);
      c.y += c.vy * dt * (h / 700); c.x += Math.sin(c.phase) * c.drift * dt;
      if (c.y > h + c.size) { c.state = 'gone'; setTimeout(() => started && spawnCharacter(), rand(1500,4000)); }
    } else {
      const progress=clamp((c.life-TIMING.feedback)/TIMING.transform,0,1);
      const eased=progress*progress*(3-2*progress);
      c.alpha = 1-eased; c.scale = reduced?1:1+eased*.18;
      if (c.alpha <= 0) c.state = 'gone';
    }
    if(c.hitTarget){
      c.hitTarget.hidden=c.state!=='falling'||c.alpha<.1;
      c.hitTarget.style.left=(c.x-c.size*.65)+'px';c.hitTarget.style.top=(c.y-c.size*.65)+'px';
      c.hitTarget.style.width=c.hitTarget.style.height=(c.size*1.3)+'px';
    }
    if (c.state === 'gone') {c.hitTarget?.remove();return;}
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rotation); ctx.scale(c.scale, c.scale);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `700 ${c.size}px "UD Digi Kyokasho NK-B", "uddigikyokasho-pro", sans-serif`;
    if(c.kanjiImage) {
      const ratio=c.kanjiImage.naturalWidth/c.kanjiImage.naturalHeight;
      const iw=c.size*Math.min(1,ratio), ih=c.size/Math.max(1,ratio);
      ctx.globalAlpha=c.alpha;ctx.drawImage(c.kanjiImage,-iw/2,-ih/2,iw,ih);
      ctx.restore();return;
    }
    ctx.shadowColor = 'rgba(225,239,240,.45)'; ctx.shadowBlur = c.size * .08;
    const darkScene=scenes.some(s=>['lightning','rain','rainbow','fire','moon'].includes(s.entry.behavior)&&sceneOpacity(s)>.45);
    ctx.fillStyle = darkScene?`rgba(255,249,230,${c.alpha*.96})`:`rgba(28,48,56,${c.alpha * .87})`; ctx.fillText(c.glyph, 0, 0);
    ctx.lineWidth = Math.max(1, c.size * .012); ctx.strokeStyle = `rgba(255,255,249,${c.alpha * .2})`; ctx.strokeText(c.glyph, 1, 1);
    ctx.restore();
  }

  function sceneOpacity(scene) {
    if (scene.life < 0) return 0;
    const smooth = value => value * value * (3 - 2 * value);
    const enter = smooth(clamp(scene.life / (scene.enterDuration || 2.2), 0, 1));
    const exit = smooth(clamp((scene.max - scene.life) / (scene.exitDuration || 2.2), 0, 1));
    return Math.min(enter, exit);
  }

  function frame(now) {
    const elapsed = Math.max(0, (now - last) / 1000);
    const dt = Math.min(elapsed, .04); last = now;
    ctx.clearRect(0, 0, w, h);
    scenes.forEach(s => {
      s.life += elapsed; const fade = sceneOpacity(s);
      if (s.life < 0 || fade <= 0) return;
      window.TenzerRenderBudget.draw(ctx, s, fade, w, h, reduced);
    });
    resolveCharacterSpacing();
    characters.forEach(c => drawCharacter(c, dt));
    ripples.forEach(r => {
      r.r += dt * 74; r.alpha -= dt * .15;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.lineWidth = 1.4; ctx.strokeStyle = `hsla(${r.hue},55%,52%,${Math.max(0,r.alpha)})`; ctx.stroke();
    });
    for (let i = characters.length - 1; i >= 0; i--) if (characters[i].state === 'gone') characters.splice(i, 1);
    for (let i = ripples.length - 1; i >= 0; i--) if (ripples[i].alpha <= 0) ripples.splice(i, 1);
    for (let i = scenes.length - 1; i >= 0; i--) if (scenes[i].life > scenes[i].max) scenes.splice(i, 1);
    requestAnimationFrame(frame);
  }

  async function loadKanjiFonts() {
    if (!document.fonts) return;
    await window.tenzerFontsReady;
    await window.tenzerLocalFontsReady;
    await Promise.race([
      document.fonts.load('700 120px "UD Digi Kyokasho NK-B"', entries.map(e=>e.glyph||'').join('')),
      new Promise(resolve=>setTimeout(resolve,3000))
    ]);
  }

  async function start(keepWelcome=false) {
    if(keepWelcome!==true)intro.classList.add('hidden');
    if (started || !ready) return; started = true;
    const initialCount = clamp(Math.round(w / 1600) + 2, 3, 7);
    for (let i = 0; i < initialCount; i++) {
      spawnCharacter(h * (.1 + (i / Math.max(1, initialCount - 1)) * .78));
    }
  }

  async function initialize() {
    const status=document.querySelector('#dataset-status');
    begin.disabled=true;begin.textContent='Loading artwork…';
    try {
      const dataset=await window.TenzerConfig.load(new URLSearchParams(location.search).get('dataset') || 'config.json?v=20261105-five-photos');
      document.title=dataset.title;document.body.style.background=dataset.background;
      const results=await Promise.allSettled(dataset.entries.map(window.TenzerScenes.prepare));
      entries=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
      const missing=results.map((r,i)=>r.status==='rejected'?dataset.entries[i].meaning:null).filter(Boolean);
      if(!entries.length)throw Error('No artwork could be loaded. Check the asset paths and connection.');
      spawnCounts=entries.map(()=>0);
      await loadKanjiFonts().catch(()=>{});
      status.textContent=missing.length?'Unavailable artwork: '+missing.join(', ')+'. Other characters are ready.':'';
      if(new URLSearchParams(location.search).get('dataset')==='flower-review.json') setupFlowerReview();
      ready=true;begin.disabled=false;begin.textContent='Explore';start(true);
    } catch(error) {
      status.textContent='Unable to start: '+error.message;
      begin.textContent='Artwork unavailable';
    }
  }

  function setupFlowerReview() {
    document.body.classList.add('flower-review-mode');
    document.querySelector('.review-link')?.remove();
    const heading=document.querySelector('#intro h1');if(heading)heading.textContent='Flower Image Review';
    const copy=document.querySelector('#intro .welcome-copy');
    const panel=document.createElement('nav');panel.className='flower-review-panel';panel.setAttribute('aria-label','Choose a Flower candidate');
    const title=document.createElement('strong');title.textContent='花 · Flower candidates';panel.append(title);
    const buttons=document.createElement('div');buttons.className='flower-review-buttons';panel.append(buttons);
    const status=document.createElement('p');status.id='flower-review-status';status.setAttribute('aria-live','polite');status.textContent='Choose an image to preview it on the wall.';
    panel.append(status);
    entries.forEach((entry,index)=>{
      const button=document.createElement('button');button.type='button';button.textContent=`${index+1} · ${entry.reviewImageId}`;button.setAttribute('aria-pressed','false');
      button.addEventListener('click',async()=>{
        await start();
        burst({...entry,state:'falling',x:w/2,y:h/2,size:Math.min(w,h)*.13});
        buttons.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        status.textContent=`Flower ${index+1} · ${entry.reviewImageId}`;
      });buttons.append(button);
    });
    const back=document.createElement('a');back.href='index.html';back.textContent='Back to prototype';panel.append(back);
    document.querySelector('#experience').append(panel);
  }

  function bindWallInput() {
    if (window.Hammer) {
      const manager = new Hammer.Manager(canvas, {
        touchAction: 'none',
        inputClass: window.PointerEvent ? Hammer.PointerEventInput : undefined
      });
      const tap = new Hammer.Tap({
        event: 'walltap', pointers: 1, taps: 1,
        time: 520, threshold: 30, posThreshold: 44
      });
      const press = new Hammer.Press({
        event: 'wallpress', pointers: 1,
        time: 330, threshold: 34
      });
      manager.add([tap, press]);

      let lastActivation = -Infinity;
      manager.on('walltap wallpress', event => {
        const now = performance.now();
        // Some infrared frames can satisfy both recognizers. Treat them as one
        // intentional selection rather than opening the same scene twice.
        if (now - lastActivation < 220) return;
        lastActivation = now;
        if (!started) start();
        interact(event.center.x, event.center.y);
      });
      return;
    }

    // The artwork remains usable if the gesture library cannot be loaded.
    canvas.addEventListener('pointerup', event => {
      if (event.button !== 0) return;
      if (!started) start();
      interact(event.clientX, event.clientY);
    });
  }

  addEventListener('resize', resize); resize(); requestAnimationFrame(frame);
  begin.addEventListener('click', start);
  soundButton.addEventListener('click', toggleSound);
  const aboutButton=document.querySelector('#about'),aboutDialog=document.querySelector('#about-dialog');
  aboutButton.addEventListener('click',()=>aboutDialog.showModal());
  aboutDialog.addEventListener('click',e=>{if(e.target!==aboutDialog)return;const r=aboutDialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)aboutDialog.close();});
  aboutDialog.addEventListener('close',()=>aboutButton.focus());
  bindWallInput();
  initialize();
  addEventListener('keydown', e => { if(aboutDialog.open||e.target.closest?.('button,a,input,textarea,select'))return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!started) start(); else { const c = characters.find(c => c.state === 'falling'); if (c) burst(c); } } });
})();
